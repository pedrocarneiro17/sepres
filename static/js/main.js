// main.js - Sistema DP (Tailwind + máscaras)

const API_URL = window.location.origin + '/api';

// Se a sessão expirar, qualquer requisição que retornar 401 leva ao login
const _fetchOriginal = window.fetch;
window.fetch = function (...args) {
    return _fetchOriginal.apply(this, args).then(function (resp) {
        if (resp.status === 401) {
            window.location.href = '/login';
        }
        return resp;
    });
};

let colaboradores = [];
let lancamentos = [];
let feriasLista = [];
let afastamentosLista = [];
let decimoLista = [];
let colabIdToDelete = null;

// ==================== HELPERS DE MÁSCARA / MOEDA ====================

// Formata um número para o padrão brasileiro "1.234,56"
// Escapa texto vindo de dados (nome, cargo, observações...) antes de colocá-lo em innerHTML
// ou em atributos HTML — evita que alguém injete código pelo cadastro (XSS).
function esc(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, ch => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function numeroBR(n) {
    return (parseFloat(n) || 0).toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

// Lê um campo monetário mascarado ("R$ 1.234,56" / "1.234,56") e devolve Number
function lerMoeda(el) {
    if (!el) return 0;
    let s = (el.value || '').toString().trim();
    if (!s) return 0;
    s = s.replace(/R\$/g, '').replace(/\s/g, '');
    // remove separador de milhar (.) e troca vírgula decimal por ponto
    s = s.replace(/\./g, '').replace(',', '.');
    const n = parseFloat(s.replace(/[^0-9.\-]/g, ''));
    return isNaN(n) ? 0 : n;
}

// Escreve um valor numérico já formatado em um campo monetário
function setMoeda(el, valor) {
    if (!el) return;
    el.value = numeroBR(valor);
}

// Máscara ao digitar em campos de dinheiro (últimos dígitos = centavos)
function mascararMoeda(el) {
    let digits = (el.value || '').replace(/\D/g, '');
    if (digits === '') { el.value = ''; return; }
    const num = parseInt(digits, 10) / 100;
    el.value = num.toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

// Máscara de CPF: 000.000.000-00
function mascararCPF(el) {
    let v = (el.value || '').replace(/\D/g, '').slice(0, 11);
    v = v.replace(/(\d{3})(\d)/, '$1.$2')
         .replace(/(\d{3})(\d)/, '$1.$2')
         .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
    el.value = v;
}

// Delegação global: qualquer campo .money ou .cpf recebe máscara automaticamente.
// Registrado na fase de CAPTURA (true) para que a máscara formate o valor ANTES
// dos recálculos (calc-field / calc-liquido) lerem o campo.
document.addEventListener('input', function (e) {
    const t = e.target;
    if (!t || !t.classList) return;
    if (t.classList.contains('money')) mascararMoeda(t);
    else if (t.classList.contains('cpf')) mascararCPF(t);
}, true);

// ==================== HELPERS DE MODAL ====================

function abrirModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    m.classList.remove('hidden');
    m.classList.add('flex');
    document.body.classList.add('overflow-hidden');
}

// ==================== SIDEBAR (mobile) ====================

function toggleSidebar() {
    const sb = document.getElementById('sidebar');
    const bd = document.getElementById('sidebarBackdrop');
    if (!sb) return;
    sb.classList.toggle('-translate-x-full');
    if (bd) bd.classList.toggle('hidden');
}

// Recolhe/expande o menu no desktop e guarda a preferência
function collapseSidebar() {
    const colapsado = document.body.classList.toggle('sidebar-collapsed');
    localStorage.setItem('sidebarCollapsed', colapsado ? '1' : '0');
    atualizarIconeColapsar();
}

function atualizarIconeColapsar() {
    const icon = document.getElementById('collapseIcon');
    if (!icon) return;
    const colapsado = document.body.classList.contains('sidebar-collapsed');
    icon.className = colapsado ? 'fas fa-angle-right text-xs' : 'fas fa-angle-left text-xs';
}

// ==================== SELECT CUSTOMIZADO (dropdown arredondado) ====================
// Substitui o menu nativo do <select> por um dropdown estilizado, mantendo o
// <select> original (oculto) como fonte de dados para não quebrar a lógica.

let csMenuAberto = null; // função que fecha o menu atualmente aberto

function inicializarSelectsCustomizados(escopo) {
    (escopo || document).querySelectorAll('select.input:not([data-cs])').forEach(configurarSelectCustomizado);
}

function configurarSelectCustomizado(select) {
    select.dataset.cs = '1';

    const wrapper = document.createElement('div');
    wrapper.className = 'cs-wrapper';
    select.parentNode.insertBefore(wrapper, select);
    wrapper.appendChild(select);
    select.classList.add('cs-native');

    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'cs-button input';
    botao.innerHTML = '<span class="cs-label"></span><i class="fas fa-chevron-down cs-chevron"></i>';
    wrapper.appendChild(botao);

    const menu = document.createElement('div');
    menu.className = 'cs-menu hidden';
    document.body.appendChild(menu);

    function atualizarLabel() {
        const opt = select.options[select.selectedIndex];
        botao.querySelector('.cs-label').textContent = opt ? opt.textContent : '';
        botao.classList.toggle('cs-placeholder', !opt || opt.value === '');
    }

    function sincronizarDisabled() {
        botao.disabled = select.disabled;
        botao.classList.toggle('cs-disabled', select.disabled);
    }

    // Selects com mais opções que isso ganham uma caixa de busca no topo do menu
    const LIMITE_BUSCA = 6;

    function construirMenu() {
        menu.innerHTML = '';
        const opcoes = Array.from(select.options);
        let inputBusca = null;

        if (opcoes.length > LIMITE_BUSCA) {
            inputBusca = document.createElement('input');
            inputBusca.type = 'text';
            inputBusca.className = 'cs-busca';
            inputBusca.placeholder = 'Buscar...';
            inputBusca.addEventListener('click', e => e.stopPropagation());
            inputBusca.addEventListener('input', filtrarOpcoes);
            inputBusca.addEventListener('keydown', function (e) {
                if (e.key === 'Escape') {
                    fecharMenu();
                } else if (e.key === 'Enter') {
                    e.preventDefault();
                    const primeiraVisivel = lista.querySelector('.cs-option:not(.cs-oculta)');
                    if (primeiraVisivel) primeiraVisivel.click();
                }
            });
            menu.appendChild(inputBusca);
        }

        const lista = document.createElement('div');
        lista.className = 'cs-lista';
        menu.appendChild(lista);

        opcoes.forEach((opt, i) => {
            const item = document.createElement('div');
            item.className = 'cs-option' + (i === select.selectedIndex ? ' cs-selected' : '');
            item.textContent = opt.textContent;
            item.dataset.texto = opt.textContent.toLowerCase();
            item.addEventListener('click', function (e) {
                e.stopPropagation();
                select.value = opt.value;
                select.dispatchEvent(new Event('change', { bubbles: true }));
                atualizarLabel();
                fecharMenu();
            });
            lista.appendChild(item);
        });

        function filtrarOpcoes() {
            const termo = inputBusca.value.trim().toLowerCase();
            lista.querySelectorAll('.cs-option').forEach(item => {
                item.classList.toggle('cs-oculta', !(!termo || item.dataset.texto.includes(termo)));
            });
        }

        return inputBusca;
    }

    function posicionarMenu() {
        const r = botao.getBoundingClientRect();
        menu.style.position = 'fixed';
        menu.style.top = (r.bottom + 6) + 'px';
        menu.style.left = r.left + 'px';
        menu.style.width = r.width + 'px';
    }

    function abrirMenu() {
        if (select.disabled) return;
        if (csMenuAberto) csMenuAberto();
        const inputBusca = construirMenu();
        posicionarMenu();
        menu.classList.remove('hidden');
        botao.classList.add('cs-open');
        csMenuAberto = fecharMenu;
        if (inputBusca) setTimeout(() => inputBusca.focus(), 0);
    }

    function fecharMenu() {
        menu.classList.add('hidden');
        botao.classList.remove('cs-open');
        if (csMenuAberto === fecharMenu) csMenuAberto = null;
    }

    botao.addEventListener('click', function (e) {
        e.stopPropagation();
        if (menu.classList.contains('hidden')) abrirMenu(); else fecharMenu();
    });

    // Sincronização com o <select> original
    select.addEventListener('change', atualizarLabel);
    const descValor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    Object.defineProperty(select, 'value', {
        configurable: true,
        get() { return descValor.get.call(this); },
        set(v) { descValor.set.call(this, v); atualizarLabel(); }
    });
    new MutationObserver(function () {
        atualizarLabel();
        sincronizarDisabled();
    }).observe(select, { childList: true, attributes: true, attributeFilter: ['disabled'] });

    atualizarLabel();
    sincronizarDisabled();
}

// Fecha o dropdown ao clicar fora, rolar a página ou redimensionar — mas NÃO quando
// a rolagem acontece dentro do próprio menu (senão o menu fecha assim que o usuário
// tenta rolar a lista para ver mais itens).
document.addEventListener('click', function () { if (csMenuAberto) csMenuAberto(); });
window.addEventListener('scroll', function (e) {
    const dentroDoMenu = e.target && e.target.closest && e.target.closest('.cs-menu');
    if (csMenuAberto && !dentroDoMenu) csMenuAberto();
}, true);
window.addEventListener('resize', function () { if (csMenuAberto) csMenuAberto(); });

// ==================== SELETOR DE MÊS EM PORTUGUÊS ====================
const MESES_PT = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
                  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MESES_PT_ABREV = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function inicializarSeletoresMes(escopo) {
    (escopo || document).querySelectorAll('input.mes-ptbr:not([data-mp])').forEach(configurarSeletorMes);
}

function configurarSeletorMes(input) {
    input.dataset.mp = '1';
    input.classList.add('cs-native');

    const wrapper = document.createElement('div');
    wrapper.className = 'cs-wrapper';
    input.parentNode.insertBefore(wrapper, input);
    wrapper.appendChild(input);

    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'cs-button input';
    botao.innerHTML = '<span class="cs-label"></span><i class="fas fa-calendar-days cs-chevron"></i>';
    wrapper.appendChild(botao);

    const painel = document.createElement('div');
    painel.className = 'cs-menu mp-panel hidden';
    document.body.appendChild(painel);

    let anoView = new Date().getFullYear();

    function parse() {
        const v = input.value;
        if (v && /^\d{4}-\d{2}$/.test(v)) {
            const [a, m] = v.split('-').map(Number);
            return { ano: a, mes: m };
        }
        return null;
    }

    function atualizarLabel() {
        const p = parse();
        botao.querySelector('.cs-label').textContent = p ? `${MESES_PT[p.mes - 1]} de ${p.ano}` : 'Selecione';
        botao.classList.toggle('cs-placeholder', !p);
    }

    function construirPainel() {
        const p = parse();
        painel.innerHTML = `
            <div class="mb-2 flex items-center justify-between px-1">
                <button type="button" class="mp-nav" data-d="-1"><i class="fas fa-chevron-left"></i></button>
                <span class="text-sm font-semibold text-slate-700">${anoView}</span>
                <button type="button" class="mp-nav" data-d="1"><i class="fas fa-chevron-right"></i></button>
            </div>
            <div class="grid grid-cols-3 gap-1">
                ${MESES_PT_ABREV.map((m, i) => {
                    const sel = p && p.ano === anoView && p.mes === i + 1;
                    return `<button type="button" class="mp-mes ${sel ? 'cs-selected' : ''}" data-m="${i + 1}">${m}</button>`;
                }).join('')}
            </div>`;
        painel.querySelectorAll('.mp-nav').forEach(b => b.addEventListener('click', e => {
            e.stopPropagation();
            anoView += parseInt(b.dataset.d);
            construirPainel();
        }));
        painel.querySelectorAll('.mp-mes').forEach(b => b.addEventListener('click', e => {
            e.stopPropagation();
            const mm = String(b.dataset.m).padStart(2, '0');
            input.value = `${anoView}-${mm}`;
            input.dispatchEvent(new Event('change', { bubbles: true }));
            atualizarLabel();
            fechar();
        }));
    }

    function posicionar() {
        const r = botao.getBoundingClientRect();
        painel.style.position = 'fixed';
        painel.style.top = (r.bottom + 6) + 'px';
        painel.style.left = r.left + 'px';
        painel.style.width = Math.max(r.width, 240) + 'px';
    }

    function abrir() {
        if (input.disabled) return;
        if (csMenuAberto) csMenuAberto();
        const p = parse();
        anoView = p ? p.ano : new Date().getFullYear();
        construirPainel();
        posicionar();
        painel.classList.remove('hidden');
        botao.classList.add('cs-open');
        csMenuAberto = fechar;
    }

    function fechar() {
        painel.classList.add('hidden');
        botao.classList.remove('cs-open');
        if (csMenuAberto === fechar) csMenuAberto = null;
    }

    botao.addEventListener('click', e => {
        e.stopPropagation();
        painel.classList.contains('hidden') ? abrir() : fechar();
    });

    // Sincroniza quando o valor é definido programaticamente
    const descValor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    Object.defineProperty(input, 'value', {
        configurable: true,
        get() { return descValor.get.call(this); },
        set(v) { descValor.set.call(this, v); atualizarLabel(); }
    });
    input.addEventListener('change', atualizarLabel);

    atualizarLabel();
}

function fecharModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    m.classList.add('hidden');
    m.classList.remove('flex');
    document.body.classList.remove('overflow-hidden');
}

// ==================== NOTIFICAÇÕES (toast) ====================

function notificar(mensagem, tipo = 'success') {
    let cont = document.getElementById('toastContainer');
    if (!cont) {
        cont = document.createElement('div');
        cont.id = 'toastContainer';
        cont.className = 'fixed top-4 right-4 z-[100] flex flex-col gap-2';
        document.body.appendChild(cont);
    }
    const estilos = {
        success: { icon: 'fa-circle-check', box: 'border-emerald-200 bg-emerald-50 text-emerald-800', ic: 'text-emerald-500' },
        error:   { icon: 'fa-circle-exclamation', box: 'border-rose-200 bg-rose-50 text-rose-800', ic: 'text-rose-500' },
        info:    { icon: 'fa-circle-info', box: 'border-sepres-200 bg-sepres-50 text-sepres-800', ic: 'text-sepres-600' }
    };
    const e = estilos[tipo] || estilos.success;
    const t = document.createElement('div');
    t.className = `flex max-w-sm items-start gap-3 rounded-xl border ${e.box} px-4 py-3 text-sm shadow-lg transition-all duration-300 translate-x-4 opacity-0`;
    t.innerHTML = `<i class="fas ${e.icon} ${e.ic} mt-0.5"></i><span class="flex-1"></span>`;
    t.querySelector('span').textContent = mensagem;
    cont.appendChild(t);
    requestAnimationFrame(() => t.classList.remove('translate-x-4', 'opacity-0'));
    setTimeout(() => {
        t.classList.add('translate-x-4', 'opacity-0');
        setTimeout(() => t.remove(), 300);
    }, 3500);
}

// Confirmação estilizada (substitui window.confirm). Retorna Promise<boolean>.
function confirmar(mensagem, opcoes = {}) {
    return new Promise(resolve => {
        let modal = document.getElementById('modalConfirmar');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'modalConfirmar';
            modal.className = 'fixed inset-0 z-[100] hidden items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm';
            modal.innerHTML = `
                <div class="w-full max-w-md rounded-2xl bg-white shadow-xl">
                    <div class="flex items-center gap-3 border-b border-slate-100 px-6 py-4">
                        <span class="flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 text-amber-600"><i class="fas fa-circle-question"></i></span>
                        <h3 class="text-lg font-semibold text-slate-900" id="confTitulo">Confirmar</h3>
                        <button type="button" class="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100" title="Fechar" id="confFechar"><i class="fas fa-times"></i></button>
                    </div>
                    <div class="px-6 py-5 text-sm text-slate-600" id="confMsg"></div>
                    <div class="flex justify-end gap-3 border-t border-slate-100 px-6 py-4">
                        <button type="button" class="btn-primary" id="confOk">Confirmar</button>
                    </div>
                </div>`;
            document.body.appendChild(modal);
        }
        modal.querySelector('#confTitulo').textContent = opcoes.titulo || 'Confirmar';
        modal.querySelector('#confMsg').textContent = mensagem;
        const btnOk = modal.querySelector('#confOk');
        const btnFechar = modal.querySelector('#confFechar');
        btnOk.className = opcoes.perigo ? 'btn-danger' : 'btn-primary';
        btnOk.textContent = opcoes.confirmar || 'Confirmar';

        const fechar = () => { modal.classList.add('hidden'); modal.classList.remove('flex'); };
        btnOk.onclick = () => { fechar(); resolve(true); };
        btnFechar.onclick = () => { fechar(); resolve(false); };
        modal.classList.remove('hidden');
        modal.classList.add('flex');
    });
}

// Após um form.reset(), atualiza os rótulos dos controles customizados (selects e
// seletores de mês), pois o reset nativo não dispara o setter interceptado.
let refrescandoControles = false;
function refrescarControlesCustom(container) {
    // Trava de reentrada: alguns 'change' reagem chamando esta função de novo (ex.: troca do
    // mês no lançamento), o que antes gerava recursão infinita.
    if (!container || refrescandoControles) return;
    refrescandoControles = true;
    try {
        container.querySelectorAll('select[data-cs], input[data-mp]').forEach(el => {
            el.dispatchEvent(new Event('change', { bubbles: false }));
        });
    } finally {
        refrescandoControles = false;
    }
}

// Impede que a tecla Enter dentro de um formulário salve os dados.
// O salvamento só deve ocorrer ao clicar no botão. (Enter em textarea continua normal.)
function impedirEnterSubmit(e) {
    if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
        e.preventDefault();
    }
}

// ==================== INICIALIZAÇÃO ====================

document.addEventListener('DOMContentLoaded', function () {
    atualizarIconeColapsar();
    carregarDados();
    configurarEventos();
    inicializarSelectsCustomizados();
    inicializarSeletoresMes();
});

async function carregarDados() {
    try {
        const response = await fetch(`${API_URL}/dados`);
        if (!response.ok) {
            throw new Error(`Erro do servidor: ${response.status}`);
        }
        const dados = await response.json();
        colaboradores = Array.isArray(dados.colaboradores) ? dados.colaboradores : [];
        lancamentos = Array.isArray(dados.lancamentos) ? dados.lancamentos : [];
        feriasLista = Array.isArray(dados.ferias) ? dados.ferias : [];
        afastamentosLista = Array.isArray(dados.afastamentos) ? dados.afastamentos : [];
        decimoLista = Array.isArray(dados.decimoTerceiro) ? dados.decimoTerceiro : [];

        // Ordena por nome (A-Z) uma única vez aqui, para que toda tela que lista
        // colaboradores (selects, tabelas, filtros) já receba em ordem alfabética.
        colaboradores.sort((a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR', { sensitivity: 'base' }));

        renderizar();
    } catch (error) {
        console.error('Erro ao carregar dados:', error);
        notificar('Erro ao conectar com o servidor. Verifique se o servidor está rodando.', 'error');
    }
}

function configurarEventos() {
    // Forms
    const formColab = document.getElementById('formColaborador');
    if (formColab) {
        formColab.addEventListener('submit', salvarColaborador);
        formColab.addEventListener('keydown', impedirEnterSubmit);
        document.getElementById('btnCancelarColab').addEventListener('click', limparFormColaborador);
    }

    const formLanc = document.getElementById('formLancamento');
    if (formLanc) {
        formLanc.addEventListener('submit', salvarLancamento);
        formLanc.addEventListener('keydown', impedirEnterSubmit);
        document.getElementById('btnCancelarLanc').addEventListener('click', limparFormLancamento);

        const colaboradorField = document.getElementById('lancColaborador');
        const mesField = document.getElementById('lancMes');
        if (colaboradorField && mesField) {
            colaboradorField.addEventListener('change', atualizarBadgeContratoLancamento);
            colaboradorField.addEventListener('change', verificarLancamentoExistente);
            mesField.addEventListener('change', verificarLancamentoExistente);

            // O mês escolhido também define quais colaboradores com contrato por prazo ainda
            // aparecem no select (só nos meses em que tinham contrato).
            mesField.addEventListener('change', function () {
                const selecionadoAntes = colaboradorField.value;
                atualizarSelectColaboradores();
                const aindaDisponivel = Array.from(colaboradorField.options).some(o => o.value === selecionadoAntes);
                if (selecionadoAntes && !aindaDisponivel) {
                    colaboradorField.value = '';
                    atualizarBadgeContratoLancamento();
                } else {
                    colaboradorField.value = selecionadoAntes;
                }
                refrescarControlesCustom(document.getElementById('formLancamento'));
            });
        }

        document.querySelectorAll('.calc-field').forEach(field => {
            field.addEventListener('input', calcularTotalRecebido);
        });
        document.querySelectorAll('.calc-liquido').forEach(field => {
            field.addEventListener('input', calcularLiquidoTotal);
        });
        document.querySelectorAll('.calc-eva').forEach(field => {
            field.addEventListener('input', calcularLiquidoTotal);
        });

        // Busca por nome e por período na lista de lançamentos
        const filtroNomeLanc = document.getElementById('filtroNomeLanc');
        if (filtroNomeLanc) filtroNomeLanc.addEventListener('input', renderizarLancamentos);
        const filtroPeriodoLanc = document.getElementById('filtroPeriodoLanc');
        if (filtroPeriodoLanc) filtroPeriodoLanc.addEventListener('change', renderizarLancamentos);
        configurarFiltrosListaLancamentos();

        // Pagamentos por empréstimo (linhas dinâmicas): soma no total ao editar
        const listaEmp = document.getElementById('emprestimosDetalheLista');
        if (listaEmp) {
            listaEmp.addEventListener('input', function (e) {
                if (e.target.classList.contains('emp-pago')) recomputarEmprestimoTotal();
            });
        }
    }

    // Filtros do dashboard (uma linha que controla gráficos, indicadores e tabelas)
    const filtroCompetencia = document.getElementById('filtroCompetencia');
    if (filtroCompetencia) {
        ['filtroCompetencia', 'filtroMes', 'filtroContrato', 'filtroEmpresa'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.addEventListener('change', aplicarFiltrosDashboard);
        });
        document.getElementById('btnLimparFiltros').addEventListener('click', limparFiltros);
    }

    // Modal exclusão
    const btnConfirmar = document.getElementById('confirmarExclusaoColab');
    if (btnConfirmar) {
        btnConfirmar.addEventListener('click', confirmarExclusaoColaborador);
    }
}

let periodoLancInicializado = false;

function renderizar() {
    const pathname = window.location.pathname;
    if (pathname.includes('index') || pathname.endsWith('/')) {
        renderizarDashboard();
    } else if (pathname.includes('colaboradores')) {
        renderizarColaboradores();
        const urlParams = new URLSearchParams(window.location.search);
        const editarId = urlParams.get('editar');
        if (editarId) {
            window.history.replaceState({}, document.title, window.location.pathname);
            setTimeout(() => editarColaborador(editarId), 300);
        }
    } else if (pathname.includes('decimo-terceiro')) {
        renderizarDecimo();
    } else if (pathname.includes('afastamentos')) {
        renderizarAfastamentos();
    } else if (pathname.includes('ferias')) {
        renderizarFerias();
    } else if (pathname.includes('lancamentos')) {
        // Carrega sempre o mês vigente por padrão — evita renderizar a listagem
        // inteira de uma vez. O usuário troca ou limpa o período se quiser ver outro.
        // Só na primeira abertura da tela: depois de salvar/editar um lançamento os dados
        // são recarregados e o filtro escolhido pelo usuário (inclusive "todos") se mantém.
        const filtroPeriodoLanc = document.getElementById('filtroPeriodoLanc');
        if (filtroPeriodoLanc && !periodoLancInicializado) {
            periodoLancInicializado = true;
            if (!filtroPeriodoLanc.value) filtroPeriodoLanc.value = new Date().toISOString().substring(0, 7);
        }

        renderizarLancamentos();
        configurarFiltroContratoLancamento();
        atualizarSelectColaboradores();

        const urlParams = new URLSearchParams(window.location.search);
        const editarId = urlParams.get('editar');
        const visualizarId = urlParams.get('visualizar');
        if (editarId) {
            window.history.replaceState({}, document.title, window.location.pathname);
            setTimeout(() => editarLancamento(editarId), 300);
        } else if (visualizarId) {
            window.history.replaceState({}, document.title, window.location.pathname);
            setTimeout(() => visualizarLancamento(visualizarId), 300);
        }
    }
}

// ==================== BADGES ====================

function badgeContratacao(tipo) {
    const map = {
        'CLT': 'bg-sepres-50 text-sepres-800 ring-sepres-600/20',
        'Mensalista': 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
        'Diarista': 'bg-sky-50 text-sky-700 ring-sky-600/20'
    };
    const cls = map[tipo] || 'bg-slate-100 text-slate-600 ring-slate-500/20';
    return `<span class="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${cls}">${tipo || '-'}</span>`;
}

function badgeStatus(status) {
    return status === 'finalizado'
        ? '<span class="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20"><i class="fas fa-check-circle"></i> Finalizado</span>'
        : '<span class="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20"><i class="fas fa-clock"></i> Em Aberto</span>';
}

function botaoAcao(onclick, cor, icone, title) {
    // Paleta contida: neutro por padrão, cor só reservada para ações críticas
    // (excluir = risco, finalizar = confirmação positiva) — o resto usa o mesmo
    // cinza discreto, na linha do visual mais sóbrio da marca.
    const cores = {
        edit: 'text-slate-500 hover:bg-slate-100',
        delete: 'text-rose-600 hover:bg-rose-50',
        finalize: 'text-emerald-600 hover:bg-emerald-50',
        view: 'text-slate-500 hover:bg-slate-100',
        recibo: 'text-slate-500 hover:bg-slate-100',
        reabrir: 'text-slate-500 hover:bg-slate-100',
        premio: 'text-slate-500 hover:bg-slate-100',
        autonomo: 'text-slate-500 hover:bg-slate-100'
    };
    return `<button onclick="${onclick}" title="${title}" class="inline-flex h-9 w-9 items-center justify-center rounded-lg transition ${cores[cor]}"><i class="fas ${icone}"></i></button>`;
}

// ==================== COLABORADORES ====================

async function salvarColaborador(e) {
    e.preventDefault();

    const editId = document.getElementById('colabEditId').value;

    // Coletar empréstimos
    const emprestimos = [];
    document.querySelectorAll('.emprestimo-item').forEach(item => {
        const valor = lerMoeda(item.querySelector('.emprestimo-valor'));
        const parcelas = parseInt(item.querySelector('.emprestimo-parcelas').value) || 1;
        const inicio = item.querySelector('.emprestimo-inicio').value;
        const descricao = item.querySelector('.emprestimo-descricao').value;
        const emprestimoId = item.dataset.emprestimoId;

        if (valor > 0 && inicio) {
            emprestimos.push({
                id: emprestimoId || (Date.now() + Math.random()),
                valor: valor,
                parcelas: parcelas,
                inicio: inicio,
                descricao: descricao || 'Sem descrição'
            });
        }
    });

    const dados = {
        id: editId || '',
        nome: document.getElementById('colabNome').value,
        cpf: document.getElementById('colabCPF').value,
        endereco: document.getElementById('colabEndereco').value,
        funcao: document.getElementById('colabFuncao').value,
        empresa: document.getElementById('colabEmpresa').value,
        contratacao: document.getElementById('colabContratacao').value,
        admissao: document.getElementById('colabAdmissao')?.value || '',
        contratos: lerPeriodosContrato(),
        remuneracao: lerMoeda(document.getElementById('colabRemuneracao')),
        premio: lerMoeda(document.getElementById('colabPremio')),
        valorDiaria: lerMoeda(document.getElementById('colabValorDiaria')),
        total: lerMoeda(document.getElementById('colabTotal')),
        valeRefeicao: document.getElementById('colabValeRefeicao').value,
        valeTransporte: document.getElementById('colabValeTransporte').value,
        seguroVida: document.getElementById('colabSeguroVida').value,
        planoOdonto: document.getElementById('colabPlanoOdonto')?.value || 'Não',
        dependentes: parseInt(document.getElementById('colabDependentes')?.value || 0),
        temAdiantamento: document.getElementById('colabTemAdiantamento')?.value || 'Não',
        valorAdiantamento: lerMoeda(document.getElementById('colabValorAdiantamento')),
        tipoAdiantamento: document.getElementById('colabTipoAdiantamento')?.value || 'Espécie',
        emprestimos: emprestimos,
        observacoes: document.getElementById('colabObservacoes').value,
        demitidoEm: document.getElementById('colabDemitidoEm').value || null,
        rescisao: lerMoeda(document.getElementById('colabRescisao')),
        fgts: lerMoeda(document.getElementById('colabFgts'))
    };

    // Remover/encurtar um período não apaga lançamentos, mas deixa meses já lançados
    // fora de qualquer contrato (o colaborador some do select desses meses). Avisa antes.
    if (editId && dados.contratacao !== 'CLT' && dados.contratos.length > 0) {
        const mesesFora = [...new Set(lancamentos
            .filter(l => l.colaboradorId === editId && !dados.contratos.some(p => periodoCobreMes(p, l.mes)))
            .map(l => l.mes))].sort();
        if (mesesFora.length > 0) {
            const lista = mesesFora.map(formatarMesAno).join(', ');
            const ok = await confirmar(
                `Estes meses já têm lançamento, mas ficarão fora dos períodos de contrato: ${lista}. Os lançamentos NÃO são apagados, porém o colaborador não aparecerá mais no select desses meses (não dá para editar nem lançar de novo). Salvar mesmo assim?`,
                { titulo: 'Meses com lançamento fora do contrato', confirmar: 'Salvar mesmo assim', perigo: true }
            );
            if (!ok) return;
        }
    }

    try {
        const response = await fetch(`${API_URL}/colaboradores`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(dados)
        });

        if (!response.ok) {
            const erro = await response.json();
            notificar(erro.erro || 'Erro ao salvar colaborador', 'error');
            return;
        }

        const salvo = await response.json();
        notificar('Colaborador salvo com sucesso!', 'success');
        await carregarDados();
        // Mantém o colaborador salvo na tela (modo edição), em vez de limpar
        if (salvo && salvo.id) {
            editarColaborador(salvo.id);
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao salvar colaborador', 'error');
    }
}

// Tipo de contratação já salvo do colaborador em edição ('' = sem tipo; null = cadastro novo).
let contratacaoSalva = null;

function limparFormColaborador() {
    contratacaoSalva = null;
    document.getElementById('btnExcluirColabForm').style.display = 'none';
    document.getElementById('formColaborador').reset();
    document.getElementById('colabEditId').value = '';
    document.getElementById('formColabTitle').textContent = 'Cadastrar Colaborador';
    document.getElementById('emprestimosContainer').innerHTML = '';
    setMoeda(document.getElementById('colabRemuneracao'), 0);
    setMoeda(document.getElementById('colabPremio'), 0);
    setMoeda(document.getElementById('colabTotal'), 0);
    setMoeda(document.getElementById('colabValorAdiantamento'), 0);
    setMoeda(document.getElementById('colabValorDiaria'), 0);
    setMoeda(document.getElementById('colabRescisao'), 0);
    setMoeda(document.getElementById('colabFgts'), 0);
    if (typeof contadorEmprestimos !== 'undefined') {
        contadorEmprestimos = 0;
    }
    if (typeof atualizarContratacao === 'function') atualizarContratacao();
    if (typeof toggleDiaria === 'function') toggleDiaria();
    if (typeof toggleDependentes === 'function') toggleDependentes();
    if (typeof toggleAdiantamento === 'function') toggleAdiantamento();
    if (typeof togglePremio === 'function') togglePremio();
    refrescarControlesCustom(document.getElementById('formColaborador'));

    document.getElementById('periodosContratoContainer').innerHTML = '';
    if (typeof togglePeriodosContrato === 'function') togglePeriodosContrato();

    // A tela abre com foco na listagem — formulário e lista são mutuamente exclusivos:
    // só um fica visível por vez.
    const painel = document.getElementById('painelFormColaborador');
    if (painel) painel.style.display = 'none';
    const painelLista = document.getElementById('painelListaColaboradores');
    if (painelLista) painelLista.style.display = 'block';
}

// ---------- Períodos de contrato (Mensalista/Diarista) ----------

function adicionarPeriodoContrato(inicio = '', fim = '') {
    const container = document.getElementById('periodosContratoContainer');
    const linha = document.createElement('div');
    linha.className = 'flex max-w-md items-center gap-2';
    linha.innerHTML = `
        <input type="date" class="input compact min-w-0 flex-1 periodo-inicio" title="Início do período" value="${esc(inicio)}">
        <span class="shrink-0 text-xs text-slate-500">até</span>
        <input type="date" class="input compact min-w-0 flex-1 periodo-fim" title="Fim do período (vazio = em aberto)" value="${esc(fim)}">
        <button type="button" class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600" title="Remover período"><i class="fas fa-trash"></i></button>`;
    linha.querySelector('button').onclick = async () => {
        // Linha em branco some direto; com datas preenchidas, pede confirmação.
        const temDatas = linha.querySelector('.periodo-inicio').value || linha.querySelector('.periodo-fim').value;
        if (temDatas && !await confirmar('Remover este período de contrato? A remoção só vale depois de salvar o colaborador.',
            { titulo: 'Remover período', confirmar: 'Remover', perigo: true })) return;
        linha.remove();
    };
    container.appendChild(linha);
}

function lerPeriodosContrato() {
    return Array.from(document.querySelectorAll('#periodosContratoContainer > div'))
        .map(l => ({ inicio: l.querySelector('.periodo-inicio').value, fim: l.querySelector('.periodo-fim').value }))
        .filter(p => p.inicio || p.fim);
}

function carregarPeriodosContrato(contratos) {
    const container = document.getElementById('periodosContratoContainer');
    container.innerHTML = '';
    (contratos || []).forEach(p => adicionarPeriodoContrato(p.inicio, p.fim));
    // Mensalista/Diarista sem nenhum período: mostra uma linha em branco para preencher.
    if (typeof togglePeriodosContrato === 'function') togglePeriodosContrato();
}

// Um período cobre o mês (YYYY-MM) se começa até o fim do mês e termina a partir do
// início dele. Início vazio = desde sempre; fim vazio = em aberto.
function periodoCobreMes(p, mes) {
    return (!p.inicio || p.inicio.substring(0, 7) <= mes) && (!p.fim || mes <= p.fim.substring(0, 7));
}

// CLT e quem não tem períodos cadastrados não têm controle de vigência (sempre disponíveis).
function colaboradorAtivoNoMes(c, mes) {
    // Demitido: só aparece até o mês da saída (o histórico dele continua intacto).
    if (c.demitidoEm && mes && mes > c.demitidoEm.substring(0, 7)) return false;
    if (c.contratacao === 'CLT' || !c.contratos || c.contratos.length === 0 || !mes) return true;
    return c.contratos.some(p => periodoCobreMes(p, mes));
}

// Situação hoje: 'vigente' | 'intervalo' (fora do contrato, mas há período futuro)
// | 'encerrado' (todos os períodos já terminaram) | null (sem controle).
function situacaoContrato(c) {
    if (c.demitidoEm && c.demitidoEm <= new Date().toLocaleDateString('sv-SE')) return 'demitido';
    if (c.contratacao === 'CLT' || !c.contratos || c.contratos.length === 0) return null;
    const hoje = new Date().toISOString().substring(0, 10);
    if (c.contratos.some(p => (!p.inicio || p.inicio <= hoje) && (!p.fim || hoje <= p.fim))) return 'vigente';
    return c.contratos.some(p => p.inicio && p.inicio > hoje) ? 'intervalo' : 'encerrado';
}

// Há dados preenchidos no formulário de colaborador (editando ou já começando a
// preencher um novo)? Usado para avisar antes de descartar ao abrir "Novo".
function formColaboradorTemDados() {
    const painel = document.getElementById('painelFormColaborador');
    if (!painel || painel.style.display === 'none') return false;
    if (document.getElementById('colabEditId').value) return true;
    if (document.getElementById('colabNome').value.trim()) return true;
    if (document.getElementById('colabCPF').value.trim()) return true;
    return false;
}

// Mostra o formulário zerado para um novo colaborador, escondendo a lista.
async function abrirNovoColaborador() {
    if (formColaboradorTemDados()) {
        const ok = await confirmar(
            'Já há dados preenchidos no colaborador atual. Quer mesmo abrir um novo colaborador e descartar essas informações?',
            { titulo: 'Descartar colaborador atual?', confirmar: 'Abrir novo', perigo: true }
        );
        if (!ok) return;
    }
    limparFormColaborador();
    const painel = document.getElementById('painelFormColaborador');
    if (painel) painel.style.display = 'block';
    const painelLista = document.getElementById('painelListaColaboradores');
    if (painelLista) painelLista.style.display = 'none';
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Único botão "Voltar" da tela: se o formulário estiver aberto, fecha ele e volta
// pra listagem; se já estiver na listagem, volta pro Dashboard.
function voltarColaboradores() {
    const painel = document.getElementById('painelFormColaborador');
    if (painel && painel.style.display !== 'none') {
        limparFormColaborador();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
        window.location.href = '/';
    }
}

// Colaboradores com contrato encerrado somem da listagem por padrão — esta chave
// existe para consultá-los (e renovar o contrato adicionando um novo período).
let mostrarColabEncerrados = false;

function toggleMostrarEncerrados() {
    mostrarColabEncerrados = document.getElementById('checkMostrarEncerrados').checked;
    renderizarColaboradores();
}

function badgeSituacaoContrato(c) {
    const situacao = situacaoContrato(c);
    if (situacao === 'demitido') return ` <span class="ml-1 inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-inset ring-slate-500/20">Demitido em ${esc(dataBR(c.demitidoEm))}</span>`;
    if (situacao === 'encerrado') return ' <span class="ml-1 inline-flex rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-inset ring-rose-600/20">Contrato encerrado</span>';
    if (situacao === 'intervalo') return ' <span class="ml-1 inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20">Fora do contrato</span>';
    return '';
}

function renderizarColaboradores() {
    const tbody = document.getElementById('tabelaColaboradores');
    if (!tbody) return;

    const lista = mostrarColabEncerrados ? colaboradores : colaboradores.filter(c => !['encerrado', 'demitido'].includes(situacaoContrato(c)));

    if (lista.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="py-10 text-center text-slate-400"><i class="fas fa-users-slash mb-2 block text-2xl"></i>Nenhum colaborador cadastrado</td></tr>`;
        return;
    }

    tbody.innerHTML = lista.map(c => `
        <tr class="border-b border-slate-100 transition hover:bg-slate-50" data-contratacao="${esc(c.contratacao)}">
            <td class="px-4 py-3 font-medium text-slate-800">${esc(c.nome)}${badgeSituacaoContrato(c)}</td>
            <td class="px-4 py-3 text-slate-600">${esc(c.cpf)}</td>
            <td class="px-4 py-3 text-slate-600">${esc(c.funcao || '-')}</td>
            <td class="px-4 py-3">${badgeContratacao(c.contratacao)}</td>
            <td class="px-4 py-3 font-medium text-slate-800">${formatarMoeda(c.total || c.remuneracao || 0)}</td>
            <td class="px-4 py-3">
                <div class="flex items-center justify-center gap-1">
                    ${botaoAcao(`editarColaborador('${c.id}')`, 'edit', 'fa-pen', 'Editar colaborador')}
                </div>
            </td>
        </tr>
    `).join('');
    if (typeof filtrarColaboradores === 'function') filtrarColaboradores();
}

function editarColaborador(id) {
    const c = colaboradores.find(colab => colab.id === id);
    if (!c) return;

    const painel = document.getElementById('painelFormColaborador');
    if (painel) painel.style.display = 'block';
    const painelLista = document.getElementById('painelListaColaboradores');
    if (painelLista) painelLista.style.display = 'none';

    document.getElementById('colabEditId').value = c.id;
    // Tipo salvo do colaborador em edição (usado na exceção da Gerenciadora; ver atualizarContratacao).
    contratacaoSalva = c.contratacao || '';
    document.getElementById('btnExcluirColabForm').style.display = '';
    document.getElementById('colabNome').value = c.nome;
    document.getElementById('colabCPF').value = c.cpf;
    document.getElementById('colabEndereco').value = c.endereco || '';
    document.getElementById('colabFuncao').value = c.funcao || '';
    if (document.getElementById('colabEmpresa')) {
        document.getElementById('colabEmpresa').value = c.empresa || 'Engenharia';
        if (typeof atualizarContratacao === 'function') atualizarContratacao();
    }
    document.getElementById('colabContratacao').value = c.contratacao;
    if (typeof toggleDiaria === 'function') toggleDiaria();
    if (typeof togglePeriodosContrato === 'function') togglePeriodosContrato();
    if (document.getElementById('colabAdmissao')) {
        document.getElementById('colabAdmissao').value = c.admissao || '';
    }
    carregarPeriodosContrato(c.contratos);
    setMoeda(document.getElementById('colabRemuneracao'), c.remuneracao || 0);
    setMoeda(document.getElementById('colabPremio'), c.premio || 0);
    setMoeda(document.getElementById('colabValorDiaria'), c.valorDiaria || 0);
    setMoeda(document.getElementById('colabTotal'), c.total || 0);
    document.getElementById('colabValeRefeicao').value = c.valeRefeicao;
    document.getElementById('colabValeTransporte').value = c.valeTransporte;
    document.getElementById('colabSeguroVida').value = c.seguroVida;
    if (document.getElementById('colabPlanoOdonto')) {
        document.getElementById('colabPlanoOdonto').value = c.planoOdonto || 'Não';
    }
    if (document.getElementById('colabDependentes')) {
        document.getElementById('colabDependentes').value = c.dependentes || 0;
    }
    if (document.getElementById('colabTemAdiantamento')) {
        document.getElementById('colabTemAdiantamento').value = c.temAdiantamento || 'Não';
    }
    setMoeda(document.getElementById('colabValorAdiantamento'), c.valorAdiantamento || 0);
    if (document.getElementById('colabTipoAdiantamento')) {
        document.getElementById('colabTipoAdiantamento').value = c.tipoAdiantamento || 'Espécie';
    }
    document.getElementById('colabObservacoes').value = c.observacoes || '';
    document.getElementById('colabDemitidoEm').value = c.demitidoEm || '';
    setMoeda(document.getElementById('colabRescisao'), c.rescisao || 0);
    setMoeda(document.getElementById('colabFgts'), c.fgts || 0);

    // Reaplica visibilidade condicional
    if (typeof toggleDependentes === 'function') toggleDependentes();
    if (typeof toggleAdiantamento === 'function') toggleAdiantamento();
    if (typeof togglePremio === 'function') togglePremio();

    // Empréstimos
    const container = document.getElementById('emprestimosContainer');
    container.innerHTML = '';
    if (c.emprestimos && c.emprestimos.length > 0) {
        c.emprestimos.forEach(emp => adicionarEmprestimo(emp));
    }

    document.getElementById('formColabTitle').textContent = 'Editar Colaborador';
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function abrirModalExcluir(id) {
    colabIdToDelete = id;
    abrirModal('modalExcluirColab');
}

async function confirmarExclusaoColaborador() {
    if (!colabIdToDelete) return;

    try {
        const response = await fetch(`${API_URL}/colaboradores/${colabIdToDelete}`, {
            method: 'DELETE'
        });

        if (response.ok) {
            notificar('Colaborador excluído com sucesso!', 'success');
            fecharModal('modalExcluirColab');
            // Se a exclusão veio de dentro da edição, fecha o formulário e volta para a lista.
            if (document.getElementById('colabEditId').value === colabIdToDelete) limparFormColaborador();
            await carregarDados();
        } else {
            notificar('Erro ao excluir colaborador', 'error');
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao excluir colaborador', 'error');
    }

    colabIdToDelete = null;
}

// ==================== LANÇAMENTOS ====================

function verificarLancamentoExistente() {
    const colaboradorId = document.getElementById('lancColaborador').value;
    const mes = document.getElementById('lancMes').value;
    const editId = document.getElementById('lancEditId').value;

    if (!colaboradorId || !mes || editId) return;

    const lancamentoExistente = lancamentos.find(l =>
        l.colaboradorId === colaboradorId && l.mes === mes
    );

    if (lancamentoExistente) {
        const colaborador = colaboradores.find(c => c.id === colaboradorId);
        const mesFormatado = formatarMesAno(mes);

        if (lancamentoExistente.status === 'finalizado') {
            notificar(`Já existe um lançamento FINALIZADO para ${colaborador.nome} em ${mesFormatado}. Reabra o lançamento na lista para editá-lo.`, 'info');
            document.getElementById('lancColaborador').value = '';
            document.getElementById('lancMes').value = '';
        } else {
            notificar(`Já existe um lançamento em aberto para ${colaborador.nome} em ${mesFormatado}. Carregando os dados para edição.`, 'info');
            editarLancamento(lancamentoExistente.id);
        }
    } else {
        preencherCamposAutomaticamente();
        calcularEmprestimosDoMes();
    }
}

// Mostra o tipo de contratação do colaborador selecionado e exibe/esconde o
// bloco de EVA (somente CLT). Chamada sempre que o colaborador do lançamento muda.
function atualizarBadgeContratoLancamento() {
    const colaboradorId = document.getElementById('lancColaborador')?.value;
    const badge = document.getElementById('lancContratoBadge');
    const divEva = document.getElementById('divEva');
    const divAdiantamentoContab = document.getElementById('divAdiantamentoContab');
    const colaborador = colaboradores.find(c => c.id === colaboradorId);
    const ehCLT = !!colaborador && colaborador.contratacao === 'CLT';

    if (badge) {
        badge.innerHTML = colaborador
            ? `Tipo de contratação: ${badgeContratacao(colaborador.contratacao)}`
            : '';
    }
    if (divEva) divEva.style.display = ehCLT ? 'block' : 'none';

    // Diarista: mostra o bloco de diária assim que o colaborador é selecionado,
    // sem depender de o mês já estar escolhido.
    const ehDiarista = !!colaborador && colaborador.contratacao === 'Diarista';
    const divDiaria = document.getElementById('divDiaria');
    if (divDiaria) divDiaria.style.display = ehDiarista ? 'block' : 'none';
    if (ehDiarista) setMoeda(document.getElementById('lancValorDiaria'), colaborador.valorDiaria || 0);

    // Remuneração não tem mais campo próprio na tela — preenche o valor oculto assim
    // que o colaborador é selecionado (Diarista usa diária × dias, calculado à parte).
    if (colaborador && !ehDiarista) {
        setMoeda(document.getElementById('lancRemuneracao'), colaborador.remuneracao || 0);
    } else if (!colaborador) {
        setMoeda(document.getElementById('lancRemuneracao'), 0);
    }

    // Prêmio existe para CLT e Mensalista — só Diarista não tem. Preenche assim que
    // o colaborador é selecionado, com o valor atual do cadastro. Para CLT, o campo
    // fica visualmente dentro do bloco EVA; para Mensalista, na seção Pagamento.
    const divLancPremio = document.getElementById('divLancPremio');
    const evaPremioSlot = document.getElementById('evaPremioSlot');
    const pagamentoPremioSlot = document.getElementById('pagamentoPremioSlot');
    if (divLancPremio) {
        divLancPremio.style.display = ehDiarista ? 'none' : 'block';
        const destino = ehCLT ? evaPremioSlot : pagamentoPremioSlot;
        if (destino && divLancPremio.parentElement !== destino) destino.appendChild(divLancPremio);
    }
    // O slot vazio na seção Pagamento só ocupa espaço no grid quando realmente
    // recebe o campo (Mensalista) — senão deixa um buraco na grade.
    if (pagamentoPremioSlot) pagamentoPremioSlot.style.display = ehCLT || ehDiarista ? 'none' : 'block';
    setMoeda(document.getElementById('lancBonificacao'), ehDiarista ? 0 : (colaborador ? (colaborador.premio || 0) : 0));
    if (typeof calcularTotalRecebido === 'function') calcularTotalRecebido();

    // Horas Extras: para CLT fica dentro do EVA (já que soma lá); para os demais
    // fica em Pagamento (onde soma direto no líquido).
    const divLancHorasExtras = document.getElementById('divLancHorasExtras');
    const evaHorasExtrasSlot = document.getElementById('evaHorasExtrasSlot');
    const pagamentoHorasExtrasSlot = document.getElementById('pagamentoHorasExtrasSlot');
    if (divLancHorasExtras && colaborador) {
        divLancHorasExtras.style.display = 'block';
        const destinoHoras = ehCLT ? evaHorasExtrasSlot : pagamentoHorasExtrasSlot;
        if (destinoHoras && divLancHorasExtras.parentElement !== destinoHoras) destinoHoras.appendChild(divLancHorasExtras);
    }
    if (pagamentoHorasExtrasSlot) pagamentoHorasExtrasSlot.style.display = (colaborador && !ehCLT) ? 'block' : 'none';

    // Mensalista e Diarista não têm adiantamento por contabilidade — é sempre em Espécie.
    if (divAdiantamentoContab) {
        divAdiantamentoContab.style.display = ehCLT ? 'block' : 'none';
        if (!ehCLT) {
            setMoeda(document.getElementById('lancAdiantamentoContab'), 0);
        }
    }

    // Mesmo campo para todos: CLT = "Pagamento Contab."; Mensalista/Diarista = "Pagamento em conta".
    const lblPagamentoContab = document.getElementById('lblPagamentoContab');
    if (lblPagamentoContab) lblPagamentoContab.textContent = ehCLT ? 'Pagamento Contab.' : 'Pagamento em conta';

    // Adiantamento do cadastro: preenche assim que o colaborador é selecionado,
    // sem depender de o mês já estar escolhido (editarLancamento sobrescreve
    // esses campos em seguida, quando um lançamento salvo estiver sendo aberto).
    setMoeda(document.getElementById('lancAdiantamentoEspecie'), 0);
    setMoeda(document.getElementById('lancAdiantamentoContab'), 0);
    if (colaborador && colaborador.temAdiantamento === 'Sim' && colaborador.valorAdiantamento > 0) {
        if (colaborador.contratacao === 'CLT') {
            if (colaborador.tipoAdiantamento === 'Espécie') {
                setMoeda(document.getElementById('lancAdiantamentoEspecie'), colaborador.valorAdiantamento);
            } else {
                setMoeda(document.getElementById('lancAdiantamentoContab'), colaborador.valorAdiantamento);
            }
        } else {
            setMoeda(document.getElementById('lancAdiantamentoEspecie'), colaborador.valorAdiantamento);
        }
    }
}

function preencherCamposAutomaticamente() {
    const colaboradorId = document.getElementById('lancColaborador').value;
    if (!colaboradorId) return;

    const colaborador = colaboradores.find(c => c.id === colaboradorId);
    if (!colaborador) return;

    atualizarBadgeContratoLancamento();

    // Diarista: mostra o bloco de diária e calcula a remuneração por dias trabalhados
    const ehDiarista = colaborador.contratacao === 'Diarista';
    const divDiaria = document.getElementById('divDiaria');
    if (divDiaria) divDiaria.style.display = ehDiarista ? 'block' : 'none';

    if (ehDiarista) {
        setMoeda(document.getElementById('lancValorDiaria'), colaborador.valorDiaria || 0);
        document.getElementById('lancDiasTrabalhados').value = 0;
        calcularRemuneracaoDiaria(); // remuneração = diária × dias (0 no início)
    } else {
        setMoeda(document.getElementById('lancRemuneracao'), colaborador.remuneracao || 0);
    }
    setMoeda(document.getElementById('lancBonificacao'), colaborador.premio || 0);

    // Adiantamentos — zera os dois campos antes de aplicar o novo valor, para não
    // carregar sobras do colaborador selecionado anteriormente no mesmo formulário.
    setMoeda(document.getElementById('lancAdiantamentoEspecie'), 0);
    setMoeda(document.getElementById('lancAdiantamentoContab'), 0);
    if (colaborador.temAdiantamento === 'Sim' && colaborador.valorAdiantamento > 0) {
        if (colaborador.contratacao === 'CLT') {
            if (colaborador.tipoAdiantamento === 'Espécie') {
                setMoeda(document.getElementById('lancAdiantamentoEspecie'), colaborador.valorAdiantamento);
            } else {
                setMoeda(document.getElementById('lancAdiantamentoContab'), colaborador.valorAdiantamento);
            }
        } else {
            setMoeda(document.getElementById('lancAdiantamentoEspecie'), colaborador.valorAdiantamento);
        }
    }

    // Zera os demais campos do mês para não carregar sobras do colaborador anterior.
    // Pagamento Espécie/Contab. NÃO são pré-preenchidos — são digitados manualmente
    // a cada mês, conforme como o pagamento realmente será dividido.
    setMoeda(document.getElementById('lancAssiduidade'), 0);
    setMoeda(document.getElementById('lancCombustivel'), 0);
    setMoeda(document.getElementById('lancCartaoAlimentacao'), 0);
    setMoeda(document.getElementById('lancHorasExtras'), 0);
    setMoeda(document.getElementById('lancValeTransporte'), 0);
    setMoeda(document.getElementById('lancOutros'), 0);
    setMoeda(document.getElementById('lancPagamentoEspecie'), 0);
    setMoeda(document.getElementById('lancPagamentoContab'), 0);

    calcularTotalRecebido();
}

// Soma quanto já foi pago de um empréstimo em todos os lançamentos.
// `exceptMes` (YYYY-MM) permite ignorar o mês que está sendo editado.
function calcularPagoEmprestimo(empId, exceptMes) {
    let pago = 0;
    (lancamentos || []).forEach(l => {
        if (exceptMes && l.mes === exceptMes) return;
        (l.emprestimosPagos || []).forEach(p => {
            if (String(p.id) === String(empId)) pago += (parseFloat(p.valor) || 0);
        });
    });
    return pago;
}

// Monta as linhas editáveis de empréstimo do mês. `rows` = [{id, descricao, parcela, restante, pago}]
function renderizarEmprestimosLanc(rows, readonly) {
    const container = document.getElementById('emprestimosDetalhe');
    const lista = document.getElementById('emprestimosDetalheLista');
    if (!container || !lista) return;

    if (!rows || rows.length === 0) {
        lista.innerHTML = '';
        container.style.display = 'none';
        return;
    }

    lista.innerHTML = rows.map(r => `
        <div class="emp-row flex items-center justify-between gap-3" data-emp-id="${esc(r.id)}">
            <div class="min-w-0 flex-1 text-sm">
                <span class="font-medium text-slate-700">${esc(r.descricao || 'Empréstimo')}</span>
                <span class="block text-xs text-slate-400">Parcela ${formatarMoeda(r.parcela)}${r.restante != null ? ' · saldo ' + formatarMoeda(r.restante) : ''}</span>
            </div>
            <div class="relative w-36 shrink-0">
                <span class="money-prefix">R$</span>
                <input type="text" inputmode="decimal" class="input money emp-pago pl-9" value="${numeroBR(r.pago)}" ${readonly ? 'disabled' : ''}>
            </div>
        </div>`).join('');

    container.style.display = 'block';
    recomputarEmprestimoTotal();
}

// Soma os valores pagos por empréstimo → total do campo Empréstimo → recalcula o líquido
function recomputarEmprestimoTotal() {
    const inputs = document.querySelectorAll('#emprestimosDetalheLista .emp-pago');
    if (inputs.length === 0) return;
    let total = 0;
    inputs.forEach(i => total += lerMoeda(i));
    setMoeda(document.getElementById('lancEmprestimo'), total);
    calcularLiquidoTotal();
}

function calcularEmprestimosDoMes() {
    const colaboradorId = document.getElementById('lancColaborador').value;
    const mes = document.getElementById('lancMes').value;

    if (!colaboradorId || !mes) return;

    const colaborador = colaboradores.find(c => c.id === colaboradorId);
    document.getElementById('detalhesEmprestimo').innerHTML = '';

    if (!colaborador || !colaborador.emprestimos || colaborador.emprestimos.length === 0) {
        setMoeda(document.getElementById('lancEmprestimo'), 0);
        renderizarEmprestimosLanc([]);
        return;
    }

    const [anoLanc, mesLanc] = mes.split('-').map(Number);
    const dataLancamento = new Date(anoLanc, mesLanc - 1, 1);

    const rows = [];
    colaborador.emprestimos.forEach(emp => {
        if (!/^\d{4}-\d{2}$/.test(emp.inicio || '')) return;
        const [anoInicio, mesInicio] = emp.inicio.split('-').map(Number);
        const dataInicio = new Date(anoInicio, mesInicio - 1, 1);
        if (dataLancamento < dataInicio) return; // ainda não começou

        // Quanto já foi pago em outros meses; só entra se ainda houver saldo
        const pagoAntes = calcularPagoEmprestimo(emp.id, mes);
        const restante = emp.valor - pagoAntes;
        if (restante <= 0.001) return; // já quitado

        const parcela = emp.valor / emp.parcelas;
        const sugerido = Math.min(parcela, restante);
        rows.push({
            id: emp.id,
            descricao: emp.descricao,
            parcela: parcela,
            restante: restante,
            pago: sugerido
        });
    });

    renderizarEmprestimosLanc(rows, false);
    if (rows.length === 0) setMoeda(document.getElementById('lancEmprestimo'), 0);
    calcularLiquidoTotal();
}

// Coleta os valores pagos por empréstimo das linhas do detalhamento
function coletarEmprestimosPagos() {
    return Array.from(document.querySelectorAll('#emprestimosDetalheLista .emp-row')).map(row => ({
        id: row.dataset.empId,
        valor: lerMoeda(row.querySelector('.emp-pago'))
    }));
}

// Trava de envio: enquanto um lançamento está sendo salvo, novos cliques em Salvar são ignorados.
let salvandoLancamento = false;

async function salvarLancamento(e) {
    e.preventDefault();
    if (salvandoLancamento) return;

    const editId = document.getElementById('lancEditId').value;

    const dados = {
        id: editId || '',
        colaboradorId: document.getElementById('lancColaborador').value,
        mes: document.getElementById('lancMes').value,
        ferias: 'Normal',
        diasFerias: 0,
        diasTrabalhados: parseInt(document.getElementById('lancDiasTrabalhados').value) || 0,
        remuneracao: lerMoeda(document.getElementById('lancRemuneracao')),
        bonificacao: lerMoeda(document.getElementById('lancBonificacao')),
        totalRecebido: lerMoeda(document.getElementById('lancTotalRecebido')),
        assiduidade: lerMoeda(document.getElementById('lancAssiduidade')),
        combustivel: lerMoeda(document.getElementById('lancCombustivel')),
        cartaoAlimentacao: lerMoeda(document.getElementById('lancCartaoAlimentacao')),
        adiantamentoEspecie: lerMoeda(document.getElementById('lancAdiantamentoEspecie')),
        adiantamentoContab: lerMoeda(document.getElementById('lancAdiantamentoContab')),
        horasExtras: lerMoeda(document.getElementById('lancHorasExtras')),
        valeTransporte: lerMoeda(document.getElementById('lancValeTransporte')),
        emprestimo: lerMoeda(document.getElementById('lancEmprestimo')),
        outros: lerMoeda(document.getElementById('lancOutros')),
        liquidoTotal: lerMoeda(document.getElementById('lancLiquidoTotal')),
        pagamentoContab: lerMoeda(document.getElementById('lancPagamentoContab')),
        pagamentoEspecie: lerMoeda(document.getElementById('lancPagamentoEspecie')),
        formaPagamento: document.getElementById('lancFormaPagamento').value,
        emprestimosPagos: coletarEmprestimosPagos(),
        faltas: coletarFaltas(),
        atestados: coletarAtestados(),
        status: editId ? (lancamentos.find(l => l.id === editId)?.status || 'aberto') : 'aberto'
    };

    const botaoSalvar = document.querySelector('#formLancamento button[type="submit"]');
    salvandoLancamento = true;
    if (botaoSalvar) botaoSalvar.disabled = true;
    try {
        const response = await fetch(`${API_URL}/lancamentos`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(dados)
        });

        if (response.ok) {
            notificar('Lançamento salvo com sucesso!', 'success');
            limparFormLancamento();
            await carregarDados();

            // Lançamento NOVO: continua na tela de cadastro, já limpa e no mesmo mês, pronta
            // para registrar o próximo colaborador (o filtro da lista também não muda).
            // Edição de lançamento existente volta para a listagem.
            if (!editId) {
                await abrirNovoLancamento();
                const campoMes = document.getElementById('lancMes');
                if (campoMes && dados.mes) {
                    campoMes.value = dados.mes;
                    campoMes.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }
        } else {
            const erro = await response.json().catch(() => ({}));
            notificar(erro.erro || 'Erro ao salvar lançamento', 'error');
            // Já existe: atualiza a lista para o lançamento aparecer.
            if (response.status === 409) await carregarDados();
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao salvar lançamento', 'error');
    } finally {
        salvandoLancamento = false;
        if (botaoSalvar) botaoSalvar.disabled = false;
    }
}

function limparFormLancamento() {
    document.getElementById('btnExcluirLancForm').style.display = 'none';
    document.getElementById('formLancamento').reset();
    document.getElementById('lancEditId').value = '';
    document.getElementById('formLancTitle').textContent = 'Novo Lançamento';
    document.getElementById('divDadosLancamento').style.display = 'block';

    ['lancColaborador','lancMes','lancFormaPagamento','lancDiasTrabalhados','lancRemuneracao','lancBonificacao',
     'lancAssiduidade','lancCombustivel','lancCartaoAlimentacao',
     'lancAdiantamentoEspecie','lancAdiantamentoContab','lancHorasExtras','lancValeTransporte',
     'lancEmprestimo','lancOutros','lancPagamentoContab','lancPagamentoEspecie'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.disabled = false;
    });

    // Zera campos de dinheiro
    ['lancRemuneracao','lancBonificacao','lancTotalRecebido','lancAssiduidade','lancCombustivel','lancCartaoAlimentacao',
     'lancEva','lancAdiantamentoEspecie','lancAdiantamentoContab','lancHorasExtras','lancValeTransporte',
     'lancEmprestimo','lancOutros','lancLiquidoTotal','lancPagamentoContab','lancPagamentoEspecie'].forEach(id => {
        setMoeda(document.getElementById(id), 0);
    });
    document.getElementById('detalhesEmprestimo').innerHTML = '';
    renderizarEmprestimosLanc([]);
    document.getElementById('divEva').style.display = 'none';
    document.getElementById('divLancPremio').style.display = 'none';
    document.getElementById('pagamentoPremioSlot').style.display = 'none';
    document.getElementById('divLancHorasExtras').style.display = 'none';
    document.getElementById('pagamentoHorasExtrasSlot').style.display = 'none';
    document.getElementById('lancContratoBadge').innerHTML = '';

    // Limpa Faltas e Atestados
    document.getElementById('faltasContainer').innerHTML = '';
    document.getElementById('atestadosContainer').innerHTML = '';
    if (typeof contadorFaltas !== 'undefined') contadorFaltas = 0;
    if (typeof contadorAtestados !== 'undefined') contadorAtestados = 0;

    // Reseta e esconde o bloco de diária
    document.getElementById('divDiaria').style.display = 'none';
    document.getElementById('lancDiasTrabalhados').value = 0;
    setMoeda(document.getElementById('lancValorDiaria'), 0);
    refrescarControlesCustom(document.getElementById('formLancamento'));

    const btnSalvar = document.querySelector('#formLancamento button[type="submit"]');
    if (btnSalvar) btnSalvar.style.display = '';

    const btnCancelar = document.getElementById('btnCancelarLanc');
    if (btnCancelar) btnCancelar.innerHTML = '<i class="fas fa-times"></i> Cancelar';

    // A tela abre com foco na listagem — formulário e lista são mutuamente exclusivos:
    // só um fica visível por vez.
    const painel = document.getElementById('painelFormLancamento');
    if (painel) painel.style.display = 'none';
    const painelLista = document.getElementById('painelListaLancamentos');
    if (painelLista) painelLista.style.display = 'block';
}

// Há dados preenchidos no formulário de lançamento (editando ou já começando a
// preencher um novo)? Usado para avisar antes de descartar ao abrir "Novo".
function formLancamentoTemDados() {
    const painel = document.getElementById('painelFormLancamento');
    if (!painel || painel.style.display === 'none') return false;
    if (document.getElementById('lancEditId').value) return true;
    if (document.getElementById('lancColaborador').value) return true;
    if (document.getElementById('lancMes').value) return true;
    return false;
}

// Mostra o formulário zerado para um novo lançamento, escondendo a lista.
async function abrirNovoLancamento() {
    if (formLancamentoTemDados()) {
        const ok = await confirmar(
            'Já há dados preenchidos no lançamento atual. Quer mesmo abrir um novo lançamento e descartar essas informações?',
            { titulo: 'Descartar lançamento atual?', confirmar: 'Abrir novo', perigo: true }
        );
        if (!ok) return;
    }
    limparFormLancamento();
    const painel = document.getElementById('painelFormLancamento');
    if (painel) painel.style.display = 'block';
    const painelLista = document.getElementById('painelListaLancamentos');
    if (painelLista) painelLista.style.display = 'none';
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Único botão "Voltar" da tela: se o formulário estiver aberto, fecha ele e volta
// pra listagem; se já estiver na listagem, volta pro Dashboard.
function voltarLancamentos() {
    const painel = document.getElementById('painelFormLancamento');
    if (painel && painel.style.display !== 'none') {
        limparFormLancamento();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
        window.location.href = '/';
    }
}

// Para diaristas: remuneração = valor da diária × dias trabalhados
function calcularRemuneracaoDiaria() {
    const diaria = lerMoeda(document.getElementById('lancValorDiaria'));
    const dias = parseInt(document.getElementById('lancDiasTrabalhados').value) || 0;
    setMoeda(document.getElementById('lancRemuneracao'), diaria * dias);
    calcularTotalRecebido();
}

function calcularTotalRecebido() {
    const salario = lerMoeda(document.getElementById('lancRemuneracao'));
    const premio = lerMoeda(document.getElementById('lancBonificacao'));
    setMoeda(document.getElementById('lancTotalRecebido'), salario + premio);
    calcularLiquidoTotal();
}

// Colaborador CLT selecionado no lançamento atual (usado para decidir se Horas
// Extras entra no líquido ou fica só no EVA)
function colaboradorLancamentoEhCLT() {
    const colaboradorId = document.getElementById('lancColaborador')?.value;
    const colaborador = colaboradores.find(c => c.id === colaboradorId);
    return !!colaborador && colaborador.contratacao === 'CLT';
}

// EVA (apenas CLT): Prêmio + Assiduidade + Horas Extras + Combustível — Cartão Alimentação NÃO entra.
function calcularEva() {
    const premio = lerMoeda(document.getElementById('lancBonificacao'));
    const assiduidade = lerMoeda(document.getElementById('lancAssiduidade'));
    const horasExtras = lerMoeda(document.getElementById('lancHorasExtras'));
    const combustivel = lerMoeda(document.getElementById('lancCombustivel'));
    setMoeda(document.getElementById('lancEva'), premio + assiduidade + horasExtras + combustivel);
}

function calcularLiquidoTotal() {
    calcularEva();

    const remuneracao = lerMoeda(document.getElementById('lancRemuneracao'));
    const premio = lerMoeda(document.getElementById('lancBonificacao'));
    const horasExtras = lerMoeda(document.getElementById('lancHorasExtras'));
    const valeTransporte = lerMoeda(document.getElementById('lancValeTransporte'));
    const emprestimo = lerMoeda(document.getElementById('lancEmprestimo'));
    const outros = lerMoeda(document.getElementById('lancOutros'));
    const pagamentoEspecie = lerMoeda(document.getElementById('lancPagamentoEspecie'));
    const pagamentoContab = lerMoeda(document.getElementById('lancPagamentoContab'));
    const adiantamentoEspecie = lerMoeda(document.getElementById('lancAdiantamentoEspecie'));
    const colaboradorSel = colaboradores.find(c => c.id === document.getElementById('lancColaborador')?.value);
    const ehCLT = !!colaboradorSel && colaboradorSel.contratacao === 'CLT';
    const ehDiarista = !!colaboradorSel && colaboradorSel.contratacao === 'Diarista';

    // CLT: Prêmio, Assiduidade e Horas Extras ficam só no EVA — não entram no líquido.
    // Não-CLT: não tem EVA, então Prêmio e Horas Extras entram direto no líquido.
    const baseVariavel = ehCLT ? 0 : (premio + horasExtras);

    // CLT: Líquido = Pagamento Contab. + Pagamento Espécie + Vale Transporte - Empréstimo
    //      (nada mais entra na conta; adiantamento só é registrado).
    //
    // Mensalista: o Salário Bruto NÃO entra. Líquido =
    //      Pagamento Espécie + Pagamento em conta + Prêmio + Horas Extras
    //      + Vale Transporte + Outros - Empréstimo - Adiantamento Espécie
    //      (o adiantamento sempre desconta, como no Diarista; fica negativo se só ele foi lançado).
    //
    // Diarista: o Salário Bruto (diária x dias) NÃO entra. Líquido = Horas Extras
    //      + Pagamento Espécie + Pagamento em conta + Vale Transporte + Outros
    //      - Empréstimo - Adiantamento Espécie
    //
    // "Pagamento em conta" (Mensalista/Diarista) usa o mesmo campo de Pagamento Contab. do CLT.
    let liquido;
    if (ehCLT) {
        // O Vale Transporte soma e o empréstimo (parcela paga no mês) desconta do valor final.
        liquido = pagamentoContab + pagamentoEspecie + valeTransporte - emprestimo;
    } else if (ehDiarista) {
        // A remuneração (diária x dias) fica só no Salário Bruto: o líquido soma o que é pago.
        liquido = baseVariavel + pagamentoEspecie + pagamentoContab
                  + valeTransporte + outros - emprestimo - adiantamentoEspecie;
    } else {
        liquido = pagamentoEspecie + pagamentoContab + baseVariavel
                  + valeTransporte + outros - emprestimo - adiantamentoEspecie;
    }
    setMoeda(document.getElementById('lancLiquidoTotal'), liquido);
}

// Filtros da listagem de lançamentos: contrato e status (seletores) além de busca e mês.
function configurarFiltrosListaLancamentos() {
    ['filtroTipoLanc', 'filtroStatusLanc', 'filtroPagamentoLanc'].forEach(id => {
        const campo = document.getElementById(id);
        if (campo) campo.addEventListener('change', renderizarLancamentos);
    });
}

// Pagamento lançado = tem Pagamento Espécie e/ou Pagamento Contab./em conta (mesmos campos nos
// três tipos de contratação). Lançamento de férias não conta como pendente.
function pagamentoLancado(l) {
    return (l.pagamentoEspecie || 0) > 0 || (l.pagamentoContab || 0) > 0;
}

function pagamentoPendente(l) {
    return !pagamentoLancado(l);
}

// Lançamentos que passam pelos filtros da listagem (busca por nome, período, contrato, status e pagamento).
function lancamentosFiltrados() {
    const termo = (document.getElementById('filtroNomeLanc')?.value || '').trim().toLowerCase();
    const periodo = document.getElementById('filtroPeriodoLanc')?.value || '';
    const tipo = document.getElementById('filtroTipoLanc')?.value || 'todos';
    const status = document.getElementById('filtroStatusLanc')?.value || 'todos';
    const pagamento = document.getElementById('filtroPagamentoLanc')?.value || 'todos';
    return lancamentos.filter(l => {
        if (periodo && l.mes !== periodo) return false;
        if (status !== 'todos' && l.status !== status) return false;
        if (pagamento === 'pendente' && !pagamentoPendente(l)) return false;
        if (pagamento === 'lancado' && !pagamentoLancado(l)) return false;
        const c = colaboradores.find(co => co.id === l.colaboradorId);
        if (tipo !== 'todos' && (!c || c.contratacao !== tipo)) return false;
        if (termo && (!c || !c.nome.toLowerCase().includes(termo))) return false;
        return true;
    });
}

// Finaliza todos os lançamentos EM ABERTO do mês escolhido no filtro de período
// (a busca por nome não interfere). Exige um mês selecionado.
async function finalizarTodosLancamentos() {
    const periodo = document.getElementById('filtroPeriodoLanc')?.value || '';
    if (!periodo) {
        notificar('Selecione um mês no filtro de período para finalizar todos.', 'info');
        return;
    }
    const abertos = lancamentos.filter(l => l.mes === periodo && l.status === 'aberto');
    if (abertos.length === 0) {
        notificar(`Não há lançamentos em aberto em ${formatarMesAno(periodo)}.`, 'info');
        return;
    }
    const semPagamento = abertos.filter(pagamentoPendente).length;
    const aviso = semPagamento > 0
        ? ` Atenção: ${semPagamento} ${semPagamento === 1 ? 'deles ainda está' : 'deles ainda estão'} sem Pagamento Espécie/em Conta lançado.`
        : '';
    if (!await confirmar(`Finalizar ${abertos.length} lançamento(s) em aberto de ${formatarMesAno(periodo)}?${aviso} Depois de finalizados, só dá para editar reabrindo cada um.`,
        { titulo: 'Finalizar todos', confirmar: `Finalizar ${abertos.length}` })) return;
    try {
        const response = await fetch(`${API_URL}/lancamentos/finalizar-todos`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ids: abertos.map(l => l.id) })
        });
        if (response.ok) {
            const dados = await response.json();
            notificar(`${dados.finalizados} lançamento(s) finalizado(s)!`, 'success');
            await carregarDados();
        } else {
            const dados = await response.json().catch(() => ({}));
            notificar(dados.erro || 'Erro ao finalizar lançamentos', 'error');
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao finalizar lançamentos', 'error');
    }
}

// Colaboradores com contrato vigente no mês que ainda não têm lançamento nele (respeita o filtro de contrato).
function colaboradoresSemLancamento(periodo) {
    const tipo = document.getElementById('filtroTipoLanc')?.value || 'todos';
    const comLancamento = new Set(lancamentos.filter(l => l.mes === periodo).map(l => l.colaboradorId));
    return colaboradores.filter(c =>
        (tipo === 'todos' || c.contratacao === tipo) &&
        colaboradorAtivoNoMes(c, periodo) &&
        !comLancamento.has(c.id));
}

// Lançamentos do mês sem Pagamento Espécie/em Conta (respeita o filtro de contrato).
function lancamentosSemPagamento(periodo) {
    const tipo = document.getElementById('filtroTipoLanc')?.value || 'todos';
    return lancamentos.filter(l => {
        if (l.mes !== periodo || !pagamentoPendente(l)) return false;
        const c = colaboradores.find(co => co.id === l.colaboradorId);
        return tipo === 'todos' || (c && c.contratacao === tipo);
    });
}

// Faixa de controle do mês: lançamentos sem pagamento e colaboradores sem lançamento.
function renderizarResumoPagamentos() {
    const faixa = document.getElementById('resumoPagamentosLanc');
    if (!faixa) return;
    const periodo = document.getElementById('filtroPeriodoLanc')?.value || '';
    if (!periodo) {
        faixa.classList.add('hidden'); faixa.classList.remove('flex');
        return;
    }
    const tipo = document.getElementById('filtroTipoLanc')?.value || 'todos';
    const doMes = lancamentos.filter(l => {
        if (l.mes !== periodo) return false;
        const c = colaboradores.find(co => co.id === l.colaboradorId);
        return tipo === 'todos' || (c && c.contratacao === tipo);
    });
    const pendentes = doMes.filter(pagamentoPendente).length;
    const semLanc = colaboradoresSemLancamento(periodo).length;
    const mesTxt = formatarMesAno(periodo);

    const parte1 = pendentes > 0
        ? `<span><strong class="text-amber-700">${pendentes}</strong> de ${doMes.length} lançamento(s) de ${mesTxt} <strong class="text-amber-700">sem pagamento</strong> lançado <button type="button" class="ml-1 font-medium text-sepres-700 underline hover:text-sepres-800" onclick="abrirPendencias('pagamento')">ver nomes</button></span>`
        : `<span class="text-emerald-700"><i class="fas fa-circle-check"></i> ${doMes.length > 0 ? 'Todos os ' + doMes.length + ' lançamento(s) de ' + mesTxt + ' têm pagamento lançado' : 'Nenhum lançamento em ' + mesTxt + ' ainda'}</span>`;
    const parte2 = semLanc > 0
        ? `<span><strong class="text-amber-700">${semLanc}</strong> colaborador(es) <strong class="text-amber-700">sem lançamento</strong> em ${mesTxt} <button type="button" class="ml-1 font-medium text-sepres-700 underline hover:text-sepres-800" onclick="abrirPendencias('lancamento')">ver nomes</button></span>`
        : `<span class="text-emerald-700"><i class="fas fa-circle-check"></i> Todos os colaboradores ativos têm lançamento em ${mesTxt}</span>`;
    faixa.innerHTML = parte1 + parte2;
    faixa.classList.remove('hidden'); faixa.classList.add('flex');
}

// Abre a lista pedida: 'pagamento' (lançamentos sem Espécie/em Conta) ou 'lancamento'
// (colaboradores ativos sem lançamento no mês). Clicar num nome abre o lançamento.
function abrirPendencias(tipo) {
    const periodo = document.getElementById('filtroPeriodoLanc')?.value || '';
    if (!periodo) return;
    const porNome = (a, b) => (a.nome || '').localeCompare(b.nome || '', 'pt-BR', { sensitivity: 'base' });
    const linha = (nome, detalhe, acao) => `
        <button type="button" class="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition hover:bg-slate-50" onclick="${acao}">
            <span class="font-medium text-slate-800">${esc(nome)}</span>
            <span class="flex shrink-0 items-center gap-2 text-xs text-slate-500">${detalhe}<i class="fas fa-chevron-right text-slate-300"></i></span>
        </button>`;
    const mes = formatarMesAno(periodo);
    let titulo, itens, vazio;
    if (tipo === 'pagamento') {
        const lista = lancamentosSemPagamento(periodo)
            .map(l => ({ l, c: colaboradores.find(co => co.id === l.colaboradorId) || { nome: 'Desconhecido' } }))
            .sort((x, y) => porNome(x.c, y.c));
        titulo = `Sem pagamento lançado em ${mes} (${lista.length})`;
        vazio = 'Todos os lançamentos já têm pagamento lançado.';
        itens = lista.map(({ l, c }) => linha(c.nome,
            `${esc(c.empresa || '')} ${c.contratacao ? badgeContratacao(c.contratacao) : ''} ${badgeStatus(l.status)}`,
            `abrirLancamentoDaLista('${esc(l.id)}')`));
    } else {
        const lista = colaboradoresSemLancamento(periodo).sort(porNome);
        titulo = `Sem lançamento em ${mes} (${lista.length})`;
        vazio = 'Todos os colaboradores ativos têm lançamento neste mês.';
        itens = lista.map(c => linha(c.nome,
            `${esc(c.empresa || '')} ${badgeContratacao(c.contratacao)}`,
            `novoLancamentoPara('${esc(c.id)}', '${esc(periodo)}')`));
    }
    document.getElementById('semLancTitulo').textContent = titulo;
    document.getElementById('semLancLista').innerHTML = itens.length
        ? '<div class="space-y-0.5">' + itens.join('') + '</div>'
        : `<p class="px-3 py-2 text-slate-400">${vazio}</p>`;
    abrirModal('modalSemLancamento');
}

// Abre o lançamento escolhido na lista de pendências: em aberto vai para a edição;
// finalizado abre só para visualizar (reabra pela lista se precisar editar).
function abrirLancamentoDaLista(id) {
    const l = lancamentos.find(lanc => lanc.id === id);
    if (!l) return;
    fecharModal('modalSemLancamento');
    if (l.status === 'aberto') editarLancamento(id); else visualizarLancamento(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Abre um lançamento NOVO já com o colaborador e o mês escolhidos.
async function novoLancamentoPara(colaboradorId, mes) {
    const c = colaboradores.find(co => co.id === colaboradorId);
    if (!c) return;
    fecharModal('modalSemLancamento');
    await abrirNovoLancamento();
    const painel = document.getElementById('painelFormLancamento');
    if (!painel || painel.style.display !== 'block') return; // usuário desistiu de descartar o formulário atual

    const campoMes = document.getElementById('lancMes');
    campoMes.value = mes;
    campoMes.dispatchEvent(new Event('change', { bubbles: true }));

    // Garante que o tipo do colaborador está ativo nos chips do formulário
    filtroContratoLancamento.add(c.contratacao);
    if (filtroSoAdiantamentoLancamento && c.temAdiantamento !== 'Sim') {
        filtroSoAdiantamentoLancamento = false;
        document.getElementById('lancFiltroAdiantamento')?.classList.remove('ativo');
    }
    document.querySelectorAll('#lancFiltroContratoChips .filtro-chip').forEach(chip =>
        chip.classList.toggle('ativo', filtroContratoLancamento.has(chip.dataset.tipo)));
    atualizarSelectColaboradores();

    const select = document.getElementById('lancColaborador');
    select.value = colaboradorId;
    select.dispatchEvent(new Event('change', { bubbles: true }));
}

function renderizarLancamentos() {
    const tbody = document.getElementById('tabelaLancamentos');
    if (!tbody) return;
    renderizarResumoPagamentos();

    if (lancamentos.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="py-10 text-center text-slate-400"><i class="fas fa-file-invoice mb-2 block text-2xl"></i>Nenhum lançamento registrado</td></tr>`;
        return;
    }

    const lista = lancamentosFiltrados();

    // Ordena por nome do colaborador (A-Z) e, dentro do mesmo colaborador, por mês —
    // assim os lançamentos da mesma pessoa ficam sempre agrupados e em ordem cronológica.
    lista.sort((a, b) => {
        const nomeA = colaboradores.find(co => co.id === a.colaboradorId)?.nome || '';
        const nomeB = colaboradores.find(co => co.id === b.colaboradorId)?.nome || '';
        const cmpNome = nomeA.localeCompare(nomeB, 'pt-BR', { sensitivity: 'base' });
        if (cmpNome !== 0) return cmpNome;
        return a.mes.localeCompare(b.mes);
    });

    if (lista.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="py-10 text-center text-slate-400"><i class="fas fa-magnifying-glass mb-2 block text-2xl"></i>Nenhum lançamento encontrado para os filtros aplicados</td></tr>`;
        return;
    }

    tbody.innerHTML = lista.map(l => {
        const c = colaboradores.find(co => co.id === l.colaboradorId);
        const ehCLT = c && c.contratacao === 'CLT';
        // Recibos ficam disponíveis em qualquer status: não é preciso finalizar o mês.
        let recibos = botaoAcao(`gerarRecibo('${l.id}')`, 'recibo', 'fa-file-lines', 'Gerar recibo de pagamento');
        if (ehCLT) {
            recibos += botaoAcao(`gerarReciboPremio('${l.id}')`, 'premio', 'fa-award', 'Gerar recibo do EVA (prêmio, assiduidade, horas extras e combustível)');
        } else {
            recibos += botaoAcao(`gerarReciboAutonomo('${l.id}')`, 'autonomo', 'fa-file-contract', 'Gerar recibo de pagamento de autônomo');
        }
        // Parcela de empréstimo paga no mês: recibo próprio.
        if ((l.emprestimo || 0) > 0) {
            recibos += botaoAcao(`gerarReciboEmprestimo('${l.id}')`, 'recibo', 'fa-hand-holding-dollar', 'Gerar recibo de pagamento de empréstimo');
        }

        let acoes;
        if (l.status === 'aberto') {
            acoes = botaoAcao(`editarLancamento('${l.id}')`, 'edit', 'fa-pen', 'Editar lançamento') +
                    recibos +
                    botaoAcao(`finalizarLancamento('${l.id}')`, 'finalize', 'fa-check', 'Finalizar lançamento');
        } else {
            acoes = botaoAcao(`visualizarLancamento('${l.id}')`, 'view', 'fa-eye', 'Visualizar (somente leitura)') +
                    recibos +
                    botaoAcao(`reabrirLancamento('${l.id}')`, 'reabrir', 'fa-rotate-left', 'Reabrir para edição');
        }

        // Controle: marca lançamentos que têm adiantamento registrado (espécie e/ou contab.).
        const adiantamento = (l.adiantamentoEspecie || 0) + (l.adiantamentoContab || 0);
        const marcaAdiantamento = adiantamento > 0
            ? ` <span class="ml-1 inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20" title="Adiantamento lançado">Adiantamento</span>`
            : '';

        return `
        <tr class="border-b border-slate-100 transition hover:bg-slate-50">
            <td class="px-4 py-3 font-medium text-slate-800">${esc(c ? c.nome : 'Desconhecido')}${marcaAdiantamento}</td>
            <td class="px-4 py-3 text-slate-600">${formatarMesAno(l.mes)}</td>
            <td class="px-4 py-3 font-medium text-slate-800">${formatarMoeda(l.liquidoTotal || 0)}</td>
            <td class="px-4 py-3">${badgeStatus(l.status)}</td>
            <td class="px-4 py-3"><div class="flex items-center justify-center gap-1">${acoes}</div></td>
        </tr>`;
    }).join('');
}

function editarLancamento(id) {
    const l = lancamentos.find(lanc => lanc.id === id);
    if (!l) return;

    const painel = document.getElementById('painelFormLancamento');
    if (painel) painel.style.display = 'block';
    const painelLista = document.getElementById('painelListaLancamentos');
    if (painelLista) painelLista.style.display = 'none';

    document.getElementById('lancEditId').value = l.id;
    document.getElementById('lancColaborador').value = l.colaboradorId;
    document.getElementById('lancMes').value = l.mes;
    document.getElementById('lancFormaPagamento').value = l.formaPagamento || 'Depósito';

    // Badge de tipo de contrato + bloco EVA (somente CLT)
    const colabDoLanc = colaboradores.find(c => c.id === l.colaboradorId);
    atualizarBadgeContratoLancamento();

    // Bloco de diária conforme o tipo do colaborador do lançamento
    const ehDiaristaEdit = colabDoLanc && colabDoLanc.contratacao === 'Diarista';
    const divDiariaEdit = document.getElementById('divDiaria');
    if (divDiariaEdit) divDiariaEdit.style.display = ehDiaristaEdit ? 'block' : 'none';
    if (ehDiaristaEdit) setMoeda(document.getElementById('lancValorDiaria'), colabDoLanc.valorDiaria || 0);
    document.getElementById('lancDiasTrabalhados').value = l.diasTrabalhados || 0;

    setMoeda(document.getElementById('lancRemuneracao'), l.remuneracao || 0);
    setMoeda(document.getElementById('lancBonificacao'), l.bonificacao || 0);
    setMoeda(document.getElementById('lancTotalRecebido'), l.totalRecebido || 0);
    setMoeda(document.getElementById('lancAssiduidade'), l.assiduidade || 0);
    setMoeda(document.getElementById('lancCombustivel'), l.combustivel || 0);
    setMoeda(document.getElementById('lancCartaoAlimentacao'), l.cartaoAlimentacao || 0);
    setMoeda(document.getElementById('lancAdiantamentoEspecie'), l.adiantamentoEspecie || 0);
    setMoeda(document.getElementById('lancAdiantamentoContab'), l.adiantamentoContab || 0);
    setMoeda(document.getElementById('lancHorasExtras'), l.horasExtras || 0);
    setMoeda(document.getElementById('lancValeTransporte'), l.valeTransporte || 0);
    setMoeda(document.getElementById('lancEmprestimo'), l.emprestimo || 0);
    setMoeda(document.getElementById('lancOutros'), l.outros || 0);
    setMoeda(document.getElementById('lancLiquidoTotal'), l.liquidoTotal || 0);
    setMoeda(document.getElementById('lancPagamentoContab'), l.pagamentoContab || 0);
    setMoeda(document.getElementById('lancPagamentoEspecie'), l.pagamentoEspecie || 0);

    // Lançamentos ainda em aberto (não finalizados) sempre refletem o prêmio/remuneração
    // ATUAIS do cadastro do colaborador, para não ficarem presos a um valor antigo caso
    // o cadastro seja editado depois de o lançamento já existir.
    if (l.status === 'aberto' && colabDoLanc) {
        setMoeda(document.getElementById('lancBonificacao'), colabDoLanc.premio || 0);
        if (colabDoLanc.contratacao !== 'Diarista') {
            setMoeda(document.getElementById('lancRemuneracao'), colabDoLanc.remuneracao || 0);
        }

        // Adiantamento: lançamento salvo sempre mostra o valor que foi salvo. O valor do
        // cadastro só vem como padrão ao CRIAR o lançamento (ao escolher o colaborador);
        // depois disso o usuário pode alterar só naquele lançamento e a mudança se mantém.

        calcularTotalRecebido();
    }

    calcularEva();

    // Reconstrói o detalhamento de empréstimos a partir do que foi salvo
    const loansDoColab = (colabDoLanc && colabDoLanc.emprestimos) || [];
    const rowsEdit = (l.emprestimosPagos || []).map(p => {
        const emp = loansDoColab.find(e => String(e.id) === String(p.id));
        return {
            id: p.id,
            descricao: emp ? emp.descricao : 'Empréstimo',
            parcela: emp ? (emp.valor / emp.parcelas) : (parseFloat(p.valor) || 0),
            restante: null,
            pago: parseFloat(p.valor) || 0
        };
    });
    renderizarEmprestimosLanc(rowsEdit, false);
    if (rowsEdit.length === 0) setMoeda(document.getElementById('lancEmprestimo'), l.emprestimo || 0);

    // Reconstrói as linhas de Faltas e Atestados salvas
    document.getElementById('faltasContainer').innerHTML = '';
    contadorFaltas = 0;
    (l.faltas || []).forEach(f => adicionarFalta(f));

    document.getElementById('atestadosContainer').innerHTML = '';
    contadorAtestados = 0;
    (l.atestados || []).forEach(a => adicionarAtestado(a));

    document.getElementById('divDadosLancamento').style.display = 'block';

    document.getElementById('formLancTitle').textContent = 'Editar Lançamento';
    // Excluir fica dentro da edição (e só em lançamento aberto).
    document.getElementById('btnExcluirLancForm').style.display = l.status === 'aberto' ? '' : 'none';
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function visualizarLancamento(id) {
    const l = lancamentos.find(lanc => lanc.id === id);
    if (!l) return;

    editarLancamento(id);

    ['lancColaborador','lancMes','lancFormaPagamento','lancDiasTrabalhados','lancRemuneracao','lancBonificacao',
     'lancAssiduidade','lancCombustivel','lancCartaoAlimentacao',
     'lancAdiantamentoEspecie','lancAdiantamentoContab','lancHorasExtras','lancValeTransporte',
     'lancEmprestimo','lancOutros','lancPagamentoContab','lancPagamentoEspecie'].forEach(idc => {
        const el = document.getElementById(idc);
        if (el) el.disabled = true;
    });
    document.querySelectorAll('#emprestimosDetalheLista .emp-pago').forEach(i => i.disabled = true);
    document.querySelectorAll('#faltasContainer input, #atestadosContainer input').forEach(i => i.disabled = true);
    document.querySelectorAll('#faltasContainer button, #atestadosContainer button').forEach(b => b.disabled = true);

    const btnSalvar = document.querySelector('#formLancamento button[type="submit"]');
    if (btnSalvar) btnSalvar.style.display = 'none';

    const btnCancelar = document.getElementById('btnCancelarLanc');
    if (btnCancelar) btnCancelar.innerHTML = '<i class="fas fa-times"></i> Fechar';

    document.getElementById('formLancTitle').textContent = 'Visualizar Lançamento (Somente Leitura)';
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function finalizarLancamento(id) {
    if (!await confirmar('Finalizar este lançamento?', { titulo: 'Finalizar lançamento' })) return;
    try {
        const response = await fetch(`${API_URL}/lancamentos/${id}/finalizar`, { method: 'PUT' });
        if (response.ok) {
            notificar('Lançamento finalizado!', 'success');
            await carregarDados();
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao finalizar lançamento', 'error');
    }
}

async function reabrirLancamento(id) {
    if (!await confirmar('Reabrir este lançamento para edição?', { titulo: 'Reabrir lançamento' })) return;
    try {
        const response = await fetch(`${API_URL}/lancamentos/${id}/reabrir`, { method: 'PUT' });
        if (response.ok) {
            notificar('Lançamento reaberto!', 'success');
            await carregarDados();
            editarLancamento(id);
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
            const dados = await response.json().catch(() => ({}));
            notificar(dados.erro || `Erro ao reabrir lançamento (${response.status})`, 'error');
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao reabrir lançamento', 'error');
    }
}

async function excluirLancamento(id) {
    if (!await confirmar('Excluir este lançamento? Esta ação não pode ser desfeita.', { titulo: 'Excluir lançamento', perigo: true, confirmar: 'Excluir' })) return;
    try {
        const response = await fetch(`${API_URL}/lancamentos/${id}`, { method: 'DELETE' });
        if (response.ok) {
            notificar('Lançamento excluído!', 'success');
            // Se veio de dentro da edição, fecha o formulário.
            if (document.getElementById('lancEditId').value === id) limparFormLancamento();
            await carregarDados();
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao excluir lançamento', 'error');
    }
}

// Tipos de contratação ativos no filtro do select de Colaborador (padrão: todos)
let filtroContratoLancamento = new Set(['CLT', 'Diarista', 'Mensalista']);
// Filtro extra (somado ao de contratação): só quem tem adiantamento no cadastro.
let filtroSoAdiantamentoLancamento = false;

function configurarFiltroAdiantamentoLancamento() {
    const chip = document.getElementById('lancFiltroAdiantamento');
    if (!chip) return;
    chip.addEventListener('click', function () {
        filtroSoAdiantamentoLancamento = !filtroSoAdiantamentoLancamento;
        this.classList.toggle('ativo', filtroSoAdiantamentoLancamento);
        const select = document.getElementById('lancColaborador');
        const antes = select.value;
        atualizarSelectColaboradores();
        if (antes && !Array.from(select.options).some(o => o.value === antes)) {
            select.value = '';
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }
        refrescarControlesCustom(document.getElementById('formLancamento'));
    });
}

function configurarFiltroContratoLancamento() {
    configurarFiltroAdiantamentoLancamento();
    const container = document.getElementById('lancFiltroContratoChips');
    if (!container) return;

    container.querySelectorAll('.filtro-chip').forEach(chip => {
        chip.classList.toggle('ativo', filtroContratoLancamento.has(chip.dataset.tipo));
        chip.addEventListener('click', function () {
            const tipo = this.dataset.tipo;
            if (filtroContratoLancamento.has(tipo)) {
                filtroContratoLancamento.delete(tipo);
            } else {
                filtroContratoLancamento.add(tipo);
            }
            this.classList.toggle('ativo', filtroContratoLancamento.has(tipo));

            const select = document.getElementById('lancColaborador');
            const selecionadoAntes = select.value;
            atualizarSelectColaboradores();

            // Se o colaborador selecionado saiu do filtro, limpa a seleção e os campos dependentes
            const aindaDisponivel = Array.from(select.options).some(o => o.value === selecionadoAntes);
            if (selecionadoAntes && !aindaDisponivel) {
                select.value = '';
                atualizarBadgeContratoLancamento();
            } else {
                select.value = selecionadoAntes;
            }
            refrescarControlesCustom(document.getElementById('formLancamento'));
        });
    });
}

function atualizarSelectColaboradores() {
    const select = document.getElementById('lancColaborador');
    if (!select) return;
    const valorAtual = select.value;
    const mes = document.getElementById('lancMes')?.value || '';

    // Só aparece no select quem tem um período de contrato cobrindo o mês escolhido
    // (CLT e quem não tem períodos cadastrados sempre aparecem). Meses passados em que
    // ele estava contratado continuam disponíveis, preservando o histórico.
    const lista = colaboradores.filter(c =>
        filtroContratoLancamento.has(c.contratacao) && colaboradorAtivoNoMes(c, mes) &&
        (!filtroSoAdiantamentoLancamento || c.temAdiantamento === 'Sim'));

    const options = lista.map(c => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join('');
    select.innerHTML = '<option value="">Selecione</option>' + options;
    if (lista.some(c => c.id === valorAtual)) select.value = valorAtual;
}

// Recibo de pagamento (HTML interno). CLT: só o Pagamento em espécie; Mensalista/Diarista:
// o líquido em módulo (pode estar negativo na tela por causa do adiantamento já lançado).
function reciboPagamentoHtml(l, c) {
    const clt = c.contratacao === 'CLT';
    // CLT: Pagamento em espécie + Vale transporte (e o total recebido). Demais: valor líquido.
    const especie = l.pagamentoEspecie || 0, vt = l.valeTransporte || 0;
    const linhasValor = clt
        ? `<p><strong>Pagamento em espécie:</strong> R$ ${numeroBR(especie)}</p>
        <p><strong>Vale transporte:</strong> R$ ${numeroBR(vt)}</p>
        <p><strong>Total recebido:</strong> R$ ${numeroBR(especie + vt)}</p>`
        : `<p><strong>Valor líquido:</strong> R$ ${numeroBR(Math.abs(l.liquidoTotal || 0))}</p>`;
    return `
        ${logoReciboHtml()}
        <div class="text-center" style="margin-bottom: 1.5rem;"><h4 style="font-weight:bold;">RECIBO DE PAGAMENTO EM ESPÉCIE</h4></div>
        <p><strong>Nome:</strong> ${esc(c.nome)}</p>
        <p><strong>CPF:</strong> ${esc(c.cpf)}</p>
        ${linhasValor}
        <p><strong>Data:</strong> ${new Date().toLocaleDateString('pt-BR')}</p>
        <p><strong>Mês:</strong> ${formatarMesAno(l.mes)}</p>
        <hr>
        <p>Recebi da empresa o valor acima descrito referente ao pagamento de serviços prestados.</p>
        <br><br>
        <div class="text-center">
            <p>_______________________________________</p>
            <p>Assinatura do Colaborador</p>
        </div>`;
}

function gerarRecibo(id) {
    const l = lancamentos.find(lanc => lanc.id === id);
    if (!l) return;
    const c = colaboradores.find(co => co.id === l.colaboradorId);
    if (!c) return;

    document.getElementById('reciboConteudo').innerHTML = reciboPagamentoHtml(l, c);
    abrirModal('modalRecibo');
}

// Abre a janela de impressão com o HTML dos recibos já em caixas (uma ou várias).
function abrirJanelaImpressao(corpo, opcoes = {}) {
    const janela = window.open('', '', 'width=800,height=600');
    if (!janela) {
        notificar('O navegador bloqueou a janela de impressão. Permita pop-ups para este site e tente de novo.', 'info');
        return null;
    }
    janela.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Recibo</title>
            <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fontsource/metropolis@5.0.4/400.css">
            <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fontsource/metropolis@5.0.4/600.css">
            <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fontsource/metropolis@5.0.4/700.css">
            <style>
                body { font-family: 'Metropolis', sans-serif; padding: 12px; font-size: 13px; }
                .text-center { text-align: center; }
                p { margin: 6px 0; }
                hr { border: 1px solid #000; margin: 12px 0; }
                img.recibo-logo { max-width: 160px; display: block; margin: 0 auto 12px; }
                .recibo-caixa { border: 2px solid #000; padding: 18px; max-width: 480px; margin: 0 auto 24px; page-break-inside: avoid; }
                ${opcoes.doisPorFolha ? '.recibo-caixa:nth-of-type(2n) { page-break-after: always; break-after: page; }' : ''}
            </style>
        </head>
        <body>
            ${corpo}
            <script>
                window.onload = function() {
                    window.print();
                    window.onafterprint = function() { window.close(); }
                }
            <\/script>
        </body>
        </html>
    `);
    janela.document.close();
    return janela;
}

function imprimirRecibo(elementId) {
    const conteudo = document.getElementById(elementId || 'reciboConteudo').innerHTML;
    const janela = abrirJanelaImpressao(`<div class="recibo-caixa">${conteudo}</div>`);
    if (!janela) return;

    // Quando a janela de impressão se fecha (depois de imprimir ou cancelar), fecha
    // também o modal do recibo no sistema.
    const modal = document.getElementById(elementId || 'reciboConteudo')?.closest('[id^="modal"]');
    if (modal) {
        const vigia = setInterval(() => {
            if (janela.closed) {
                clearInterval(vigia);
                fecharModal(modal.id);
            }
        }, 400);
    }
}

// ==================== RECIBOS DE PRÊMIO E ASSIDUIDADE (EVA) ====================
// Dados fixos da empresa, usados nos textos oficiais de recibo.
const EMPRESA_RECIBO = {
    nome: 'SEPRES Engenharia Ltda',
    cnpj: '00.601.780.0001-25'
};

// Caminho do arquivo de logo. Coloque a imagem em static/img/logo-sepres.jpeg
// para que ela apareça automaticamente no topo dos recibos impressos.
const LOGO_RECIBO_SRC = '/static/img/logo-sepres.jpeg';

function logoReciboHtml() {
    return `<img src="${LOGO_RECIBO_SRC}" class="recibo-logo" onerror="this.remove()" alt="${EMPRESA_RECIBO.nome}">`;
}

function formatarDataExtenso(data) {
    const meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
                   'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
    return `${data.getDate()} de ${meses[data.getMonth()]} de ${data.getFullYear()}`;
}

// Recibo de prêmio/EVA do CLT (HTML interno), no modelo do cliente.
function reciboPremioHtml(l, c) {
    const assiduidade = l.assiduidade || 0, servicos = l.horasExtras || 0, premios = l.bonificacao || 0;
    const combustivel = l.combustivel || 0;
    const total = numeroBR(assiduidade + servicos + premios + combustivel);
    const dataExtenso = formatarDataExtenso(new Date());
    return `
        ${logoReciboHtml()}
        <div class="text-center" style="margin-bottom: 1.5rem;"><h4 style="font-weight:bold;">RECIBO DE PRÊMIO</h4></div>
        <p>Eu, <strong>${esc(c.nome)}</strong>, declaro que recebi nesta data, a quantia de
        R$ ${numeroBR(assiduidade)} referente a assiduidade, R$ ${numeroBR(servicos)} referente a prestação de serviços,
        R$ ${numeroBR(premios)} referente a prêmios e R$ ${numeroBR(combustivel)} referente a vale combustível, da empresa denominada ${EMPRESA_RECIBO.nome}, inscrita no CNPJ
        ${EMPRESA_RECIBO.cnpj}, com sede na Rua Anibal Cota, n°25, Sala 06, Edifício Jardins, Jardim Itacolomi,
        Ouro Preto/MG. Totalizando o valor de R$ ${total}.</p>
        <br>
        <p>Ouro Preto/MG, ${dataExtenso}</p>
        <br><br>
        <div class="text-center">
            <p>______________________________________________________</p>
            <p>ASSINATURA</p>
        </div>
    `;
}

function gerarReciboPremio(id) {
    const l = lancamentos.find(lanc => lanc.id === id);
    if (!l) return;
    const c = colaboradores.find(co => co.id === l.colaboradorId);
    if (!c) return;

    document.getElementById('reciboEvaTitulo').textContent = 'Recibo de Prêmio (EVA)';
    document.getElementById('reciboEvaConteudo').innerHTML = reciboPremioHtml(l, c);
    abrirModal('modalReciboEva');
}

// Empresa que figura no recibo de empréstimo, conforme a empresa do colaborador.
const EMPRESAS_RECIBO_EMPRESTIMO = {
    Gerenciadora: { nome: 'SEPRES Gerenciadora Ltda', cnpj: '63.670.882/0001-76' },
    Engenharia: { nome: 'SEPRES Engenharia Ltda', cnpj: '00.601.780.0001-25' }
};

// Mês por extenso (ex.: "outubro de 2026") a partir de 'YYYY-MM'.
function mesPorExtenso(mes) {
    const meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
                   'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
    const [ano, m] = String(mes).split('-');
    return `${meses[(parseInt(m, 10) || 1) - 1]} de ${ano}`;
}

// Recibo de pagamento de empréstimo (HTML interno): a empresa declara o recebimento da
// parcela do mês (valor = soma das parcelas de empréstimo pagas no lançamento).
function reciboEmprestimoHtml(l, c) {
    const empresa = EMPRESAS_RECIBO_EMPRESTIMO[c.empresa] || EMPRESAS_RECIBO_EMPRESTIMO.Engenharia;
    const valor = numeroBR(l.emprestimo || 0);
    return `
        ${logoReciboHtml()}
        <div class="text-center" style="margin-bottom: 1.5rem;"><h4 style="font-weight:bold;">RECIBO DE PAGAMENTO DE EMPRÉSTIMO</h4></div>
        <p style="text-align: justify;">A ${empresa.nome}, pessoa jurídica de direito privado, situada na cidade de Ouro Preto,
        na Rua Anibal Cotta, n°25, Bairro Jardim Itacolomi, CEP: 35400-520, inscrita no CNPJ sob o número ${empresa.cnpj},
        vem através deste termo declarar recebimento, no valor de R$ ${valor} de <strong>${esc(c.nome)}</strong>,
        inscrito no CPF ${esc(c.cpf)}, referente ao Pagamento de parcela do empréstimo do mês ${mesPorExtenso(l.mes)}.</p>
        <br>
        <p>Data: ${new Date().toLocaleDateString('pt-BR')}</p>
        <br><br>
        <div class="text-center">
            <div style="width: 70%; max-width: 100%; margin: 0 auto 4px; border-top: 1px solid #000;"></div>
            <p>${empresa.nome}</p>
        </div>`;
}

function gerarReciboEmprestimo(id) {
    const l = lancamentos.find(lanc => lanc.id === id);
    if (!l) return;
    const c = colaboradores.find(co => co.id === l.colaboradorId);
    if (!c) return;

    document.getElementById('reciboEvaTitulo').textContent = 'Recibo de Pagamento de Empréstimo';
    document.getElementById('reciboEvaConteudo').innerHTML = reciboEmprestimoHtml(l, c);
    abrirModal('modalReciboEva');
}

// Recibo de pagamento de autônomo do Mensalista/Diarista (HTML interno): valor líquido em módulo.
function reciboAutonomoHtml(l, c) {
    const valor = numeroBR(Math.abs(l.liquidoTotal || 0));
    const dataExtenso = formatarDataExtenso(new Date());
    return `
        ${logoReciboHtml()}
        <div class="text-center" style="margin-bottom: 1.5rem;"><h4 style="font-weight:bold;">RECIBO DE PAGAMENTO DE AUTÔNOMO</h4></div>
        <p>Eu, <strong>${esc(c.nome)}</strong>, inscrito no CPF: ${esc(c.cpf)}, declaro ter recebido nesta data, da
        ${EMPRESA_RECIBO.nome}, inscrita no CNPJ ${EMPRESA_RECIBO.cnpj} com sede na Rua Anibal Cotta, n°25,
        Bairro Jardim Itacolomi, Ouro Preto, Minas Gerais, a importância líquida de R$ ${valor} (REAIS)
        referente ao pagamento de serviços prestados.</p>
        <br>
        <p>Ouro Preto, ${dataExtenso}.</p>
        <br><br>
        <div class="text-center">
            <p>__________________________________________</p>
            <p>${esc(c.nome.toUpperCase())}</p>
        </div>
    `;
}

function gerarReciboAutonomo(id) {
    const l = lancamentos.find(lanc => lanc.id === id);
    if (!l) return;
    const c = colaboradores.find(co => co.id === l.colaboradorId);
    if (!c) return;

    document.getElementById('reciboEvaTitulo').textContent = 'Recibo de Pagamento de Autônomo';
    document.getElementById('reciboEvaConteudo').innerHTML = reciboAutonomoHtml(l, c);
    abrirModal('modalReciboEva');
}

// ==================== DASHBOARD ====================

function renderizarDashboard() {
    // Por padrão, a Visão Geral abre já filtrada no mês corrente.
    document.getElementById('filtroCompetencia').value = 'mes';
    document.getElementById('filtroMes').value = new Date().toISOString().substring(0, 7);
    aplicarFiltrosDashboard();
}

// Competência selecionada: 'todos' ou 'YYYY-MM'
function getCompetencia() {
    const tipo = document.getElementById('filtroCompetencia').value;
    if (tipo !== 'mes') return 'todos';
    return document.getElementById('filtroMes').value || 'todos';
}

// Recorte único que alimenta indicadores, gráficos e tabelas
function fatiaDashboard() {
    const contrato = document.getElementById('filtroContrato').value;
    const empresa = document.getElementById('filtroEmpresa').value;
    const comp = getCompetencia();

    // Em uma competência específica, só contam colaboradores com contrato vigente naquele
    // mês (ou que já tenham lançamento nele, para não esconder histórico).
    const comLancamentoNoMes = new Set(comp === 'todos' ? [] :
        lancamentos.filter(l => l.mes === comp).map(l => l.colaboradorId));
    const colabs = colaboradores.filter(c =>
        (!contrato || c.contratacao === contrato) &&
        (!empresa || c.empresa === empresa) &&
        (comp === 'todos' || colaboradorAtivoNoMes(c, comp) || comLancamentoNoMes.has(c.id)));

    const ids = new Set(colabs.map(c => c.id));
    const lancsTodosMeses = lancamentos.filter(l => ids.has(l.colaboradorId));
    const lancs = comp === 'todos' ? lancsTodosMeses : lancsTodosMeses.filter(l => l.mes === comp);

    return { colabs, lancs, lancsTodosMeses, comp };
}

// Achata as faltas/atestados de uma lista de lançamentos em registros individuais,
// já com o colaborador e o mês do lançamento anexados (para tabelas e gráficos).
function achatarFaltas(lancs) {
    const registros = [];
    lancs.forEach(l => {
        (l.faltas || []).forEach(f => registros.push({ colaboradorId: l.colaboradorId, mes: l.mes, data: f.data, obs: f.obs }));
    });
    return registros;
}

function achatarAtestados(lancs) {
    const registros = [];
    lancs.forEach(l => {
        (l.atestados || []).forEach(a => registros.push({ colaboradorId: l.colaboradorId, mes: l.mes, data: a.data, dias: a.dias, obs: a.obs }));
    });
    return registros;
}

function aplicarFiltrosDashboard() {
    // O seletor de mês só aparece quando a competência é específica
    const competenciaEspecifica = document.getElementById('filtroCompetencia').value === 'mes';
    document.getElementById('divFiltroMes').style.display = competenciaEspecifica ? 'block' : 'none';
    if (competenciaEspecifica && !document.getElementById('filtroMes').value) {
        document.getElementById('filtroMes').value = new Date().toISOString().substring(0, 7);
    }

    const fatia = fatiaDashboard();
    atualizarCardsDashboard(fatia);
    renderizarPainelFerias(fatia);
    renderizarPainelAfastamentos(fatia);
    renderizarPainelDecimo(fatia);
    renderizarGraficos(fatia);
}

// Define o texto de um card e o title (tooltip), para valores que possam truncar
function definirValorCard(id, texto) {
    const el = document.getElementById(id);
    el.textContent = texto;
    el.title = texto;
}

function atualizarCardsDashboard(fatia) {
    const { colabs, lancs } = fatia;
    const soma = fn => lancs.reduce((s, l) => s + (fn(l) || 0), 0);

    document.getElementById('valueStat1').textContent = colabs.length;
    definirValorCard('valueStat2', formatarMoeda(soma(l => l.liquidoTotal)));
    definirValorCard('valueStat3', formatarMoeda(soma(l => (l.adiantamentoEspecie || 0) + (l.adiantamentoContab || 0))));
    definirValorCard('valueStat4', formatarMoeda(soma(l => l.emprestimo)));
    document.getElementById('valueStat5').textContent = achatarFaltas(lancs).length;
    document.getElementById('valueStat6').textContent = achatarAtestados(lancs).length;
}

// ==================== GRÁFICOS ====================
// Todos os gráficos são de SÉRIE ÚNICA, numa só cor (#4f46e5 — validada: dentro da
// banda de luminosidade, acima do piso de croma e com contraste >= 3:1 no branco).
// O cinza é reservado para de-ênfase (padrão "emphasis"), nunca como categoria.

// Cor de dados: dourado da SEPRES escurecido um pouco (#8a7d1f) para garantir
// contraste >= 3:1 sobre o fundo branco do gráfico (o tom de marca #a89826
// puro fica em ~2,9:1, abaixo do mínimo recomendado para conteúdo sobre branco).
const VIZ = { dados: '#8a7d1f', neutro: '#94a3b8', grade: '#e2e8f0', eixo: '#64748b' };
const graficos = {};

function moedaEixo(v) {
    if (Math.abs(v) >= 1000) return 'R$ ' + (v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil';
    return 'R$ ' + v.toLocaleString('pt-BR', { maximumFractionDigits: 0 });
}

function alternarVazio(canvasId, vazio) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const msg = canvas.parentNode.querySelector('.chart-vazio');
    canvas.style.visibility = vazio ? 'hidden' : 'visible';
    if (msg) {
        msg.classList.toggle('hidden', !vazio);
        msg.classList.toggle('flex', vazio);
    }
}

function graficoBarras(canvasId, labels, valores, opcoes = {}) {
    const { horizontal = false, moeda = true, cores = null } = opcoes;
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    alternarVazio(canvasId, valores.length === 0 || valores.every(v => !v));
    if (graficos[canvasId]) graficos[canvasId].destroy();

    const eixoValor = horizontal ? 'x' : 'y';
    graficos[canvasId] = new Chart(canvas, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                data: valores,
                backgroundColor: cores || VIZ.dados,
                borderRadius: 4,
                borderSkipped: false,
                maxBarThickness: 34
            }]
        },
        options: {
            indexAxis: horizontal ? 'y' : 'x',
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 300 },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: '#0f172a',
                    padding: 10,
                    cornerRadius: 8,
                    displayColors: false,
                    callbacks: {
                        label: ctx => moeda ? formatarMoeda(ctx.parsed[eixoValor]) : String(ctx.parsed[eixoValor])
                    }
                }
            },
            scales: {
                x: {
                    beginAtZero: horizontal,
                    border: { display: false },
                    grid: { display: horizontal, color: VIZ.grade },
                    ticks: {
                        color: VIZ.eixo, font: { size: 11 }, autoSkip: true,
                        maxRotation: 0, minRotation: 0,
                        maxTicksLimit: horizontal ? 5 : 12,
                        // contagens não têm casas decimais
                        precision: (horizontal && !moeda) ? 0 : undefined,
                        stepSize: (horizontal && !moeda) ? 1 : undefined,
                        callback: function (value) {
                            if (horizontal) return moeda ? moedaEixo(value) : value;
                            const l = this.getLabelForValue(value);
                            return String(l).length > 14 ? String(l).slice(0, 13) + '…' : l;
                        }
                    }
                },
                y: {
                    beginAtZero: true,
                    border: { display: false },
                    grid: { display: !horizontal, color: VIZ.grade },
                    ticks: {
                        color: VIZ.eixo, font: { size: 11 },
                        maxTicksLimit: horizontal ? 12 : 6,
                        // contagens não têm casas decimais
                        precision: (!horizontal && !moeda) ? 0 : undefined,
                        stepSize: (!horizontal && !moeda) ? 1 : undefined,
                        callback: function (value) {
                            if (!horizontal) return moeda ? moedaEixo(value) : value;
                            const l = this.getLabelForValue(value);
                            return String(l).length > 18 ? String(l).slice(0, 17) + '…' : l;
                        }
                    }
                }
            }
        }
    });
}

// Expande/recolhe o painel de detalhamento embaixo de um gráfico.
// O conteúdo é montado sempre (em renderizarGraficos), então o clique só mostra/esconde.
function toggleLegendaChart(botao) {
    const painel = document.getElementById(botao.dataset.painel);
    if (!painel) return;
    painel.classList.toggle('hidden');
    botao.classList.toggle('aberto');
}

// Preenche um painel de legenda com uma lista de linhas (nome à esquerda, valor à direita)
function montarLegendaLista(painelId, itens, montarLinha) {
    const painel = document.getElementById(painelId);
    if (!painel) return;
    if (!itens || itens.length === 0) {
        painel.innerHTML = '<div class="p-3 text-center text-xs text-slate-400">Sem dados no período filtrado</div>';
        return;
    }
    painel.innerHTML = itens.map(montarLinha).join('');
}

function renderizarGraficos(fatia) {
    if (typeof Chart === 'undefined') return;
    const { colabs, lancs, lancsTodosMeses, comp } = fatia;

    const doColab = id => colaboradores.find(c => c.id === id) || {};
    const agrupar = (arr, chave, valor) => {
        const m = {};
        arr.forEach(x => { const k = chave(x); m[k] = (m[k] || 0) + (valor(x) || 0); });
        return m;
    };

    // 1. Líquido pago por empresa (CNPJ)
    const porEmpresa = agrupar(lancs, l => doColab(l.colaboradorId).empresa || 'Não informado', l => l.liquidoTotal);
    graficoBarras('chartEmpresa', Object.keys(porEmpresa), Object.values(porEmpresa), { horizontal: true });

    // Legenda: líquido recebido por colaborador, agrupado por empresa
    const porColabEmpresa = agrupar(lancs, l => l.colaboradorId, l => l.liquidoTotal);
    const itensEmpresa = Object.entries(porColabEmpresa).map(([id, valor]) => {
        const c = doColab(id);
        return { nome: c.nome || 'Desconhecido', empresa: c.empresa || 'Não informado', valor };
    }).sort((a, b) => a.empresa.localeCompare(b.empresa) || b.valor - a.valor);
    montarLegendaLista('legendaEmpresa', itensEmpresa, i =>
        `<div class="legenda-linha"><span class="text-slate-600">${esc(i.nome)}</span><span class="font-medium text-slate-800">${formatarMoeda(i.valor)}</span></div>`);

    // 2. Evolução mensal — sempre todos os meses; o mês filtrado fica destacado
    const porMes = agrupar(lancsTodosMeses, l => l.mes, l => l.liquidoTotal);
    const meses = Object.keys(porMes).sort();
    const coresMes = comp === 'todos'
        ? VIZ.dados
        : meses.map(m => (m === comp ? VIZ.dados : VIZ.neutro));
    graficoBarras('chartEvolucao', meses.map(formatarMesAno), meses.map(m => porMes[m]), { cores: coresMes });

    // 3. Líquido pago por tipo de contrato
    const porContrato = agrupar(lancs, l => doColab(l.colaboradorId).contratacao || 'Não informado', l => l.liquidoTotal);
    graficoBarras('chartContrato', Object.keys(porContrato), Object.values(porContrato), {});

    // Legenda: líquido recebido por colaborador, agrupado por tipo de contrato (ex.: quanto cada CLT recebeu)
    const itensContrato = Object.entries(porColabEmpresa).map(([id, valor]) => {
        const c = doColab(id);
        return { nome: c.nome || 'Desconhecido', contratacao: c.contratacao || 'Não informado', valor };
    }).sort((a, b) => a.contratacao.localeCompare(b.contratacao) || b.valor - a.valor);
    montarLegendaLista('legendaContrato', itensContrato, i =>
        `<div class="legenda-linha"><span class="text-slate-600">${esc(i.nome)}</span><span class="font-medium text-slate-800">${formatarMoeda(i.valor)}</span></div>`);

    // 4. Colaboradores por tipo de contrato (quantidade)
    const headcount = {};
    colabs.forEach(c => { const k = c.contratacao || 'Não informado'; headcount[k] = (headcount[k] || 0) + 1; });
    graficoBarras('chartHeadcount', Object.keys(headcount), Object.values(headcount), { moeda: false });

    // 6. Faltas por mês (mesmo padrão: todos os meses, mês filtrado destacado)
    const faltasPorMes = {};
    achatarFaltas(lancsTodosMeses).forEach(f => { faltasPorMes[f.mes] = (faltasPorMes[f.mes] || 0) + 1; });
    graficoBarras('chartFaltas', meses.map(formatarMesAno), meses.map(m => faltasPorMes[m] || 0),
        { moeda: false, cores: coresMes });

    // Legenda: quem teve falta no período filtrado
    const itensFaltas = achatarFaltas(lancs).map(f => {
        const c = doColab(f.colaboradorId);
        return { nome: c.nome || 'Desconhecido', data: formatarData(f.data), obs: f.obs || '-' };
    }).sort((a, b) => a.nome.localeCompare(b.nome));
    montarLegendaLista('legendaFaltas', itensFaltas, i =>
        `<div class="legenda-linha"><span class="text-slate-600">${esc(i.nome)} <span class="text-slate-400">· ${esc(i.data)}</span></span><span class="max-w-[50%] truncate font-medium text-slate-800" title="${esc(i.obs)}">${esc(i.obs)}</span></div>`);

    // 7. Atestados por mês (contagem de atestados, não soma de dias)
    const atestadosPorMes = {};
    achatarAtestados(lancsTodosMeses).forEach(a => { atestadosPorMes[a.mes] = (atestadosPorMes[a.mes] || 0) + 1; });
    graficoBarras('chartAtestados', meses.map(formatarMesAno), meses.map(m => atestadosPorMes[m] || 0),
        { moeda: false, cores: coresMes });

    // Legenda: quem teve atestado no período filtrado e quantos dias
    const itensAtestados = achatarAtestados(lancs).map(a => {
        const c = doColab(a.colaboradorId);
        return { nome: c.nome || 'Desconhecido', data: formatarData(a.data), dias: a.dias || 1 };
    }).sort((a, b) => a.nome.localeCompare(b.nome));
    montarLegendaLista('legendaAtestados', itensAtestados, i =>
        `<div class="legenda-linha"><span class="text-slate-600">${esc(i.nome)} <span class="text-slate-400">· ${esc(i.data)}</span></span><span class="font-medium text-slate-800">${esc(i.dias)} dia(s)</span></div>`);
}

function limparFiltros() {
    document.getElementById('filtroCompetencia').value = 'todos';
    document.getElementById('filtroContrato').value = '';
    document.getElementById('filtroEmpresa').value = '';
    aplicarFiltrosDashboard();
}

// ==================== EXPORTAÇÃO DE PLANILHA ====================

// Abre o modal pedindo o mês só na hora de exportar (evita um segundo filtro de
// data sempre visível na tela, competindo com o filtro de período da listagem).
// Texto do modal de exportação conforme a categoria escolhida.
function atualizarDescricaoExportar() {
    const categoria = document.getElementById('exportarTipo')?.value;
    const desc = document.getElementById('exportarDescricao');
    if (!desc) return;
    if (categoria === 'eva') {
        desc.innerHTML = 'Planilha do <strong>EVA</strong> do mês: todos os <strong>CLT</strong> com lançamento no mês (inclusive zerados), com Prêmio, Assiduidade, Horas Extras, Combustível e Cartão Alimentação.';
    } else {
        const nome = categoria === 'gerenciadora' ? 'Gerenciadora' : 'Engenharia';
        desc.innerHTML = `Pagamentos do mês só da <strong>${nome}</strong>: quem tem <strong>Pagamento em Espécie</strong>, <strong>Pagamento em Conta</strong> ou <strong>Vale Transporte</strong> lançado (com o Líquido Total).`;
    }
}

function abrirExportarCSV() {
    const mesInput = document.getElementById('exportarCSVMes');
    if (mesInput && !mesInput.value) {
        mesInput.value = document.getElementById('filtroPeriodoLanc')?.value || new Date().toISOString().substring(0, 7);
        mesInput.dispatchEvent(new Event('change', { bubbles: true }));
    }
    atualizarDescricaoExportar();
    abrirModal('modalExportarCSV');
}

// Planilha .xlsx de PAGAMENTOS do mês (Nome, Empresa, Pagamento em Espécie e em Conta).
async function exportarPlanilha() {
    const mesFiltro = document.getElementById('exportarCSVMes').value;
    if (!mesFiltro) {
        notificar('Selecione um mês para exportar.', 'info');
        return;
    }
    // Categoria "EVA" (somente CLT) usa a planilha do EVA; as demais, a de pagamentos.
    if (document.getElementById('exportarTipo')?.value === 'eva') return exportarEva();
    try {
        // A categoria é a empresa: Engenharia ou Gerenciadora.
        const categoria = document.getElementById('exportarTipo')?.value || 'engenharia';
        const empresa = categoria === 'gerenciadora' ? 'Gerenciadora' : 'Engenharia';
        const tipo = 'todos';
        const resp = await fetch('/api/exportar-planilha?mes=' + encodeURIComponent(mesFiltro) + '&tipo=' + encodeURIComponent(tipo) + '&empresa=' + encodeURIComponent(empresa));
        if (!resp.ok) {
            const erro = await resp.json().catch(() => ({}));
            notificar(erro.erro || 'Erro ao gerar a planilha.', 'info');
            return;
        }
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `pagamentos_${formatarMesAno(mesFiltro).replace('/', '-')}${tipo === 'todos' ? '' : '_' + tipo}${empresa === 'todas' ? '' : '_' + empresa.toLowerCase()}.xlsx`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        fecharModal('modalExportarCSV');
        notificar(`Pagamentos de ${formatarMesAno(mesFiltro)} exportados!`, 'success');
    } catch (e) {
        notificar('Erro ao gerar a planilha.', 'info');
    }
}

// ==================== RECIBOS EM LOTE ====================
// Escolhe mês, tipo de recibo, contrato e empresa e imprime todos os recibos de uma vez.

function valorReciboLote(tipo, l, c) {
    if (tipo === 'emprestimo') return l.emprestimo || 0;
    if (tipo === 'eva') return (l.bonificacao || 0) + (l.assiduidade || 0) + (l.horasExtras || 0) + (l.combustivel || 0);
    if (tipo === 'pagamento' && c.contratacao === 'CLT') return (l.pagamentoEspecie || 0) + (l.valeTransporte || 0);
    return Math.abs(l.liquidoTotal || 0);
}

// Lançamentos do mês que entram no lote, conforme os filtros do modal.
function selecionarRecibosLote() {
    const mes = document.getElementById('reciboLoteMes').value;
    const tipo = document.getElementById('reciboLoteTipo').value;
    const contrato = document.getElementById('reciboLoteContrato').value;
    const empresa = document.getElementById('reciboLoteEmpresa').value;
    const incluirZerados = document.getElementById('reciboLoteZerados').checked;
    const itens = []; let zerados = 0;
    lancamentos.forEach(l => {
        if (l.mes !== mes) return;
        const c = colaboradores.find(co => co.id === l.colaboradorId);
        if (!c) return;
        if (tipo === 'eva' && c.contratacao !== 'CLT') return;        // EVA: só CLT
        if (tipo === 'autonomo' && c.contratacao === 'CLT') return;   // autônomo: só Mensalista/Diarista
        if (contrato !== 'todos' && c.contratacao !== contrato) return;
        if (empresa !== 'todas' && c.empresa !== empresa) return;
        const valor = valorReciboLote(tipo, l, c);
        if (valor === 0 && !incluirZerados) { zerados++; return; }
        itens.push({ l, c });
    });
    itens.sort((a, b) => (a.c.nome || '').localeCompare(b.c.nome || '', 'pt-BR', { sensitivity: 'base' }));
    return { itens, zerados, mes };
}

function atualizarPrevisaoRecibosLote() {
    const dicas = {
        pagamento: 'CLT: valor em espécie. Mensalista e Diarista: valor líquido.',
        eva: 'Somente CLT: assiduidade, prestação de serviços (horas extras), prêmios e vale combustível.',
        autonomo: 'Somente Mensalista e Diarista: valor líquido.',
        emprestimo: 'Quem pagou parcela de empréstimo no mês: valor da parcela paga.'
    };
    const dica = document.getElementById('reciboLoteDica');
    if (dica) dica.textContent = dicas[document.getElementById('reciboLoteTipo').value] || '';
    const { itens, zerados, mes } = selecionarRecibosLote();
    const el = document.getElementById('reciboLotePrevisao');
    const btn = document.getElementById('btnGerarRecibosLote');
    if (!mes) { el.textContent = 'Escolha o mês.'; btn.disabled = true; return; }
    let txt = `${itens.length} recibo(s) serão gerados em ${formatarMesAno(mes)}.`;
    if (zerados > 0) txt += ` ${zerados} ignorado(s) por estarem zerados (marque "Incluir recibos com valor zerado" para vê-los).`;
    el.textContent = txt;
    btn.disabled = itens.length === 0;
}

function abrirRecibosLote() {
    // O mês sempre abre igual ao filtro da lista (dá para trocar no modal).
    const mes = document.getElementById('reciboLoteMes');
    if (mes) {
        mes.value = document.getElementById('filtroPeriodoLanc')?.value || new Date().toISOString().substring(0, 7);
        mes.dispatchEvent(new Event('change', { bubbles: true }));
    }
    atualizarPrevisaoRecibosLote();
    abrirModal('modalRecibosLote');
}

function gerarRecibosLote() {
    const { itens } = selecionarRecibosLote();
    if (itens.length === 0) return;
    const tipo = document.getElementById('reciboLoteTipo').value;
    const construtor = { pagamento: reciboPagamentoHtml, eva: reciboPremioHtml, autonomo: reciboAutonomoHtml, emprestimo: reciboEmprestimoHtml }[tipo];
    const corpo = itens.map(({ l, c }) => `<div class="recibo-caixa">${construtor(l, c)}</div>`).join('');
    // Recibo de empréstimo é mais longo: força exatamente 2 por folha (quebra após cada par).
    const janela = abrirJanelaImpressao(corpo, { doisPorFolha: tipo === 'emprestimo' });
    if (!janela) return;
    // Fecha o modal do lote quando a janela de impressão for fechada (imprimindo ou cancelando).
    const vigia = setInterval(() => {
        if (janela.closed) { clearInterval(vigia); fecharModal('modalRecibosLote'); }
    }, 400);
}

// Planilha .xlsx do EVA do mês (somente CLT): Prêmio + Assiduidade + Horas Extras.
async function exportarEva() {
    const mesFiltro = document.getElementById('exportarCSVMes').value;
    if (!mesFiltro) {
        notificar('Selecione um mês para exportar.', 'info');
        return;
    }
    try {
        const resp = await fetch('/api/exportar-eva?mes=' + encodeURIComponent(mesFiltro));
        if (!resp.ok) {
            const erro = await resp.json().catch(() => ({}));
            notificar(erro.erro || 'Erro ao gerar a planilha do EVA.', 'info');
            return;
        }
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `eva_${formatarMesAno(mesFiltro).replace('/', '-')}.xlsx`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        fecharModal('modalExportarCSV');
        notificar(`Planilha do EVA de ${formatarMesAno(mesFiltro)} exportada!`, 'success');
    } catch (e) {
        notificar('Erro ao gerar a planilha do EVA.', 'error');
    }
}

// Planilha .xlsx de COLABORADORES (cadastro), no padrão da contabilidade.
async function exportarColaboradores() {
    try {
        const resp = await fetch('/api/exportar-colaboradores');
        if (!resp.ok) {
            const erro = await resp.json().catch(() => ({}));
            notificar(erro.erro || 'Erro ao gerar a planilha.', 'info');
            return;
        }
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `colaboradores_${new Date().toLocaleDateString('pt-BR').replace(/\//g, '-')}.xlsx`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        notificar('Planilha de colaboradores exportada!', 'success');
    } catch (e) {
        notificar('Erro ao gerar a planilha.', 'error');
    }
}

// ==================== UTILITÁRIOS ====================

function formatarMoeda(valor) {
    return (parseFloat(valor) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatarMesAno(mesAno) {
    if (!mesAno) return '-';
    const [ano, mes] = mesAno.split('-');
    const meses = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    return `${meses[parseInt(mes) - 1]}/${ano}`;
}

function formatarData(data) {
    if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return '-';
    const [ano, mes, dia] = data.split('-');
    return `${dia}/${mes}/${ano}`;
}


// ==================== FÉRIAS ====================

function dataBR(iso) {
    const [a, m, d] = String(iso).split('-');
    return `${d}/${m}/${a}`;
}

// Número de dias corridos do período (inclusive início e fim).
function diasDeFerias(f) {
    return Math.round((new Date(f.fim + 'T00:00:00') - new Date(f.inicio + 'T00:00:00')) / 86400000) + 1;
}

// O período de férias toca o mês 'YYYY-MM'?
function feriasNoMes(f, mes) {
    return f.inicio <= `${mes}-31` && f.fim >= `${mes}-01`;
}

// "10/11 a 25/11" (com o ano quando o período atravessa a virada do ano).
function periodoFeriasTexto(f) {
    const mesmoAno = f.inicio.substring(0, 4) === f.fim.substring(0, 4);
    const curta = iso => dataBR(iso).substring(0, 5);
    return mesmoAno ? `${curta(f.inicio)} a ${curta(f.fim)}` : `${dataBR(f.inicio)} a ${dataBR(f.fim)}`;
}

function situacaoFerias(f) {
    const hoje = new Date().toLocaleDateString('sv-SE');
    if (f.fim < hoje) return { texto: 'Concluídas', cor: 'bg-slate-100 text-slate-600' };
    if (f.inicio > hoje) return { texto: 'Agendadas', cor: 'bg-sky-100 text-sky-700' };
    return { texto: 'Em andamento', cor: 'bg-amber-100 text-amber-700' };
}

// Painel do Dashboard: quem tem férias na competência escolhida (respeita contrato/empresa).
function renderizarPainelFerias(fatia) {
    const painel = document.getElementById('painelFeriasMes');
    if (!painel) return;
    if (fatia.comp === 'todos') { painel.style.display = 'none'; return; }

    const ids = new Set(fatia.colabs.map(c => c.id));
    const itens = feriasLista
        .filter(f => ids.has(f.colaboradorId) && feriasNoMes(f, fatia.comp))
        .sort((x, y) => x.inicio.localeCompare(y.inicio));

    document.getElementById('feriasMesTitulo').textContent = `Férias em ${formatarMesAno(fatia.comp)}`;
    document.getElementById('feriasMesQtd').textContent = itens.length ? `${itens.length} ${itens.length === 1 ? 'colaborador' : 'colaboradores'}` : '';
    const lista = document.getElementById('feriasMesLista');
    lista.innerHTML = itens.length ? itens.map(f => {
        const c = colaboradores.find(co => co.id === f.colaboradorId) || {};
        const sit = situacaoFerias(f);
        return `<div class="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm">
            <span class="min-w-[10rem] font-medium text-slate-800">${esc(c.nome || 'Desconhecido')}</span>
            <span class="text-slate-600"><i class="fas fa-calendar-days mr-1 text-slate-400"></i>de ${esc(dataBR(f.inicio))} até ${esc(dataBR(f.fim))}</span>
            <span class="text-slate-400">${diasDeFerias(f)} dia(s)</span>
            ${(f.valorConta || 0) + (f.valorEspecie || 0) > 0 ? `<span class="text-slate-600">Conta ${esc(formatarMoeda(f.valorConta))} · Espécie ${esc(formatarMoeda(f.valorEspecie))} · <strong class="text-slate-800">${esc(formatarMoeda((f.valorConta || 0) + (f.valorEspecie || 0)))}</strong></span>` : ''}
            <span class="ml-auto rounded-full px-2.5 py-0.5 text-xs font-medium ${sit.cor}">${sit.texto}</span>
        </div>`;
    }).join('') : '<div class="px-5 py-4 text-sm text-slate-400">Ninguém com férias registradas nesta competência.</div>';

    // Pago de férias no mês: pelo mês da data do pagamento (ou do início, se não informada).
    const pagos = feriasLista.filter(f => ids.has(f.colaboradorId) &&
        (f.dataPagamento || f.inicio).substring(0, 7) === fatia.comp);
    const conta = pagos.reduce((t, f) => t + (f.valorConta || 0), 0);
    const especie = pagos.reduce((t, f) => t + (f.valorEspecie || 0), 0);
    const rodape = document.getElementById('feriasMesPagos');
    if (conta + especie > 0) {
        rodape.innerHTML = `<strong>Pago de férias no mês:</strong> em conta ${esc(formatarMoeda(conta))} · em espécie ${esc(formatarMoeda(especie))} · <strong>total ${esc(formatarMoeda(conta + especie))}</strong>`;
        rodape.style.display = 'block';
    } else {
        rodape.style.display = 'none';
    }
    painel.style.display = 'block';
}

// Painel do Dashboard: atestados e afastamentos INSS que tocam a competência escolhida.
function renderizarPainelAfastamentos(fatia) {
    const painel = document.getElementById('painelAfastMes');
    if (!painel) return;
    if (fatia.comp === 'todos') { painel.style.display = 'none'; return; }

    const ids = new Set(fatia.colabs.map(c => c.id));
    const itens = afastamentosLista
        .filter(a => ids.has(a.colaboradorId) && feriasNoMes(a, fatia.comp))
        .sort((x, y) => x.inicio.localeCompare(y.inicio));

    document.getElementById('afastMesTitulo').textContent = `Afastamentos em ${formatarMesAno(fatia.comp)}`;
    document.getElementById('afastMesQtd').textContent = itens.length ? `${itens.length} ${itens.length === 1 ? 'registro' : 'registros'}` : '';
    document.getElementById('afastMesLista').innerHTML = itens.length ? itens.map(a => {
        const c = colaboradores.find(co => co.id === a.colaboradorId) || {};
        const sit = situacaoAfastamento(a);
        const acidente = a.acidenteTrabalho ? '<span class="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-inset ring-rose-600/20">Acidente de trabalho</span>' : '';
        return `<div class="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm">
            <span class="min-w-[10rem] font-medium text-slate-800">${esc(c.nome || 'Desconhecido')}</span>
            <span class="text-slate-600">${esc(TIPOS_AFASTAMENTO[a.tipo] || a.tipo)}</span>
            <span class="text-slate-600"><i class="fas fa-calendar-days mr-1 text-slate-400"></i>de ${esc(dataBR(a.inicio))} até ${esc(dataBR(a.fim))}</span>
            <span class="text-slate-400">${diasDeFerias(a)} dia(s)</span>
            ${acidente}
            <span class="ml-auto rounded-full px-2.5 py-0.5 text-xs font-medium ${sit.cor}">${sit.texto}</span>
        </div>`;
    }).join('') : '<div class="px-5 py-4 text-sm text-slate-400">Nenhum atestado ou afastamento nesta competência.</div>';
    painel.style.display = 'block';
}

// ---- Página Férias ----

function renderizarFerias() {
    const sel = document.getElementById('feriasColaborador');
    if (!sel) return;
    const atual = sel.value;
    sel.innerHTML = '<option value="">Selecione</option>' +
        colaboradores.map(c => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join('');
    sel.value = atual;
    refrescarControlesCustom(document.getElementById('formFerias'));

    const filtro = document.getElementById('feriasFiltroSituacao').value;
    const mes = document.getElementById('feriasFiltroMes').value;
    const itens = feriasLista
        .filter(f => !filtro || situacaoFerias(f).texto === filtro)
        .filter(f => !mes || feriasNoMes(f, mes))
        .sort((x, y) => y.inicio.localeCompare(x.inicio));

    const corpo = document.getElementById('feriasTabela');
    corpo.innerHTML = itens.length ? itens.map(f => {
        const c = colaboradores.find(co => co.id === f.colaboradorId) || {};
        const sit = situacaoFerias(f);
        return `<tr class="border-t border-slate-100">
            <td class="px-4 py-3 font-medium text-slate-800">${esc(c.nome || 'Desconhecido')}<div class="text-xs font-normal text-slate-400">${esc(c.contratacao || '')}${c.empresa ? ' · ' + esc(c.empresa) : ''}</div></td>
            <td class="px-4 py-3 text-slate-700">${esc(dataBR(f.inicio))} a ${esc(dataBR(f.fim))}</td>
            <td class="px-4 py-3 text-slate-600">${diasDeFerias(f)}</td>
            <td class="px-4 py-3"><span class="rounded-full px-2.5 py-0.5 text-xs font-medium ${sit.cor}">${sit.texto}</span></td>
            <td class="px-4 py-3 text-slate-600 whitespace-nowrap" title="${esc(`Conta ${formatarMoeda(f.valorConta)} · Espécie ${formatarMoeda(f.valorEspecie)}`)}">${(f.valorConta || 0) + (f.valorEspecie || 0) > 0 ? formatarMoeda((f.valorConta || 0) + (f.valorEspecie || 0)) : '-'}</td>
            <td class="px-4 py-3 text-slate-500">${esc(f.observacoes || '')}</td>
            <td class="px-4 py-3 text-right whitespace-nowrap">${botaoAcao(`editarFerias('${esc(f.id)}')`, 'edit', 'fa-pen', 'Editar')}${botaoAcao(`excluirFerias('${esc(f.id)}')`, 'delete', 'fa-trash', 'Excluir')}</td>
        </tr>`;
    }).join('') : '<tr><td colspan="7" class="px-4 py-8 text-center text-sm text-slate-400">Nenhuma férias registrada.</td></tr>';
}

function limparFormFerias() {
    document.getElementById('formFerias').reset();
    document.getElementById('feriasEditId').value = '';
    document.getElementById('formFeriasTitulo').textContent = 'Registrar férias';
    refrescarControlesCustom(document.getElementById('formFerias'));
}

function editarFerias(id) {
    const f = feriasLista.find(x => x.id === id);
    if (!f) return;
    document.getElementById('feriasEditId').value = f.id;
    document.getElementById('feriasColaborador').value = f.colaboradorId;
    document.getElementById('feriasInicio').value = f.inicio;
    document.getElementById('feriasFim').value = f.fim;
    document.getElementById('feriasObs').value = f.observacoes || '';
    setMoeda(document.getElementById('feriasValorConta'), f.valorConta || 0);
    setMoeda(document.getElementById('feriasValorEspecie'), f.valorEspecie || 0);
    document.getElementById('feriasDataPag').value = f.dataPagamento || '';
    document.getElementById('formFeriasTitulo').textContent = 'Editar férias';
    refrescarControlesCustom(document.getElementById('formFerias'));
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function salvarFerias(e) {
    e.preventDefault();
    const dados = {
        id: document.getElementById('feriasEditId').value,
        colaboradorId: document.getElementById('feriasColaborador').value,
        inicio: document.getElementById('feriasInicio').value,
        fim: document.getElementById('feriasFim').value,
        observacoes: document.getElementById('feriasObs').value.trim(),
        valorConta: lerMoeda(document.getElementById('feriasValorConta')),
        valorEspecie: lerMoeda(document.getElementById('feriasValorEspecie')),
        dataPagamento: document.getElementById('feriasDataPag').value || null
    };
    if (!dados.colaboradorId || !dados.inicio || !dados.fim) {
        notificar('Informe o colaborador e as datas de início e fim.', 'error');
        return;
    }
    if (dados.fim < dados.inicio) {
        notificar('A data final não pode ser anterior à inicial.', 'error');
        return;
    }
    try {
        const response = await fetch(`${API_URL}/ferias`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(dados)
        });
        if (response.ok) {
            notificar('Férias salvas com sucesso!', 'success');
            limparFormFerias();
            await carregarDados();
        } else {
            const erro = await response.json().catch(() => ({}));
            notificar(erro.erro || 'Erro ao salvar férias', 'error');
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao salvar férias', 'error');
    }
}

async function excluirFerias(id) {
    if (!await confirmar('Excluir este período de férias?', { titulo: 'Excluir férias', perigo: true, confirmar: 'Excluir' })) return;
    try {
        const response = await fetch(`${API_URL}/ferias/${id}`, { method: 'DELETE' });
        if (response.ok) {
            notificar('Férias excluídas!', 'success');
            await carregarDados();
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao excluir férias', 'error');
    }
}


// ==================== AFASTAMENTOS (atestado / INSS) ====================

const TIPOS_AFASTAMENTO = { Atestado: 'Atestado', INSS: 'Afastamento INSS' };

function situacaoAfastamento(a) {
    const hoje = new Date().toLocaleDateString('sv-SE');
    if (a.fim < hoje) return { texto: 'Concluído', cor: 'bg-slate-100 text-slate-600' };
    if (a.inicio > hoje) return { texto: 'Agendado', cor: 'bg-sky-100 text-sky-700' };
    return { texto: 'Em andamento', cor: 'bg-amber-100 text-amber-700' };
}

function renderizarAfastamentos() {
    const sel = document.getElementById('afastColaborador');
    if (!sel) return;
    const atual = sel.value;
    sel.innerHTML = '<option value="">Selecione</option>' +
        colaboradores.map(c => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join('');
    sel.value = atual;
    refrescarControlesCustom(document.getElementById('formAfastamento'));

    const tipo = document.getElementById('afastFiltroTipo').value;
    const mes = document.getElementById('afastFiltroMes').value;
    const itens = afastamentosLista
        .filter(a => !tipo || a.tipo === tipo)
        .filter(a => !mes || feriasNoMes(a, mes))
        .sort((x, y) => y.inicio.localeCompare(x.inicio));

    document.getElementById('afastTabela').innerHTML = itens.length ? itens.map(a => {
        const c = colaboradores.find(co => co.id === a.colaboradorId) || {};
        const sit = situacaoAfastamento(a);
        return `<tr class="border-t border-slate-100">
            <td class="px-4 py-3 font-medium text-slate-800">${esc(c.nome || 'Desconhecido')}<div class="text-xs font-normal text-slate-400">${esc(c.contratacao || '')}${c.empresa ? ' · ' + esc(c.empresa) : ''}</div></td>
            <td class="px-4 py-3 text-slate-700">${esc(TIPOS_AFASTAMENTO[a.tipo] || a.tipo)}</td>
            <td class="px-4 py-3 text-slate-700 whitespace-nowrap">${esc(dataBR(a.inicio))} a ${esc(dataBR(a.fim))}</td>
            <td class="px-4 py-3 text-slate-600">${diasDeFerias(a)}</td>
            <td class="px-4 py-3 text-slate-600">${a.acidenteTrabalho ? '<span class="rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-inset ring-rose-600/20">Sim</span>' : 'Não'}</td>
            <td class="px-4 py-3"><span class="rounded-full px-2.5 py-0.5 text-xs font-medium ${sit.cor}">${sit.texto}</span></td>
            <td class="px-4 py-3 text-slate-500">${esc(a.observacoes || '')}</td>
            <td class="px-4 py-3 text-right whitespace-nowrap">${botaoAcao(`editarAfastamento('${esc(a.id)}')`, 'edit', 'fa-pen', 'Editar')}</td>
        </tr>`;
    }).join('') : '<tr><td colspan="8" class="px-4 py-8 text-center text-sm text-slate-400">Nenhum afastamento registrado.</td></tr>';
}

function limparFormAfastamento() {
    document.getElementById('formAfastamento').reset();
    document.getElementById('afastEditId').value = '';
    document.getElementById('formAfastTitulo').textContent = 'Registrar afastamento';
    document.getElementById('btnExcluirAfastForm').style.display = 'none';
    refrescarControlesCustom(document.getElementById('formAfastamento'));
}

function editarAfastamento(id) {
    const a = afastamentosLista.find(x => x.id === id);
    if (!a) return;
    document.getElementById('afastEditId').value = a.id;
    document.getElementById('afastColaborador').value = a.colaboradorId;
    document.getElementById('afastTipo').value = a.tipo;
    document.getElementById('afastAcidente').value = a.acidenteTrabalho ? 'sim' : 'nao';
    document.getElementById('afastInicio').value = a.inicio;
    document.getElementById('afastFim').value = a.fim;
    document.getElementById('afastObs').value = a.observacoes || '';
    document.getElementById('formAfastTitulo').textContent = 'Editar afastamento';
    document.getElementById('btnExcluirAfastForm').style.display = '';
    refrescarControlesCustom(document.getElementById('formAfastamento'));
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function salvarAfastamento(e) {
    e.preventDefault();
    const dados = {
        id: document.getElementById('afastEditId').value,
        colaboradorId: document.getElementById('afastColaborador').value,
        tipo: document.getElementById('afastTipo').value,
        inicio: document.getElementById('afastInicio').value,
        fim: document.getElementById('afastFim').value,
        acidenteTrabalho: document.getElementById('afastAcidente').value === 'sim',
        observacoes: document.getElementById('afastObs').value.trim()
    };
    if (!dados.colaboradorId || !dados.inicio || !dados.fim) {
        notificar('Informe o colaborador e as datas de início e fim.', 'error');
        return;
    }
    if (dados.fim < dados.inicio) {
        notificar('A data final não pode ser anterior à inicial.', 'error');
        return;
    }
    try {
        const response = await fetch(`${API_URL}/afastamentos`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(dados)
        });
        if (response.ok) {
            notificar('Afastamento salvo com sucesso!', 'success');
            limparFormAfastamento();
            await carregarDados();
        } else {
            const erro = await response.json().catch(() => ({}));
            notificar(erro.erro || 'Erro ao salvar afastamento', 'error');
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao salvar afastamento', 'error');
    }
}

async function excluirAfastamento(id) {
    if (!await confirmar('Excluir este afastamento?', { titulo: 'Excluir afastamento', perigo: true, confirmar: 'Excluir' })) return;
    try {
        const response = await fetch(`${API_URL}/afastamentos/${id}`, { method: 'DELETE' });
        if (response.ok) {
            notificar('Afastamento excluído!', 'success');
            if (document.getElementById('afastEditId').value === id) limparFormAfastamento();
            await carregarDados();
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao excluir afastamento', 'error');
    }
}


// ==================== 13º SALÁRIO (só CLT) ====================

function anoDecimoSelecionado() {
    return document.getElementById('decAno').value || String(new Date().getFullYear());
}

function renderizarDecimo() {
    const selAno = document.getElementById('decAno');
    if (!selAno) return;
    // Ano: anterior, atual e próximo (mantém o escolhido).
    const anoAtual = new Date().getFullYear();
    const escolhido = selAno.value || String(anoAtual);
    selAno.innerHTML = [anoAtual - 1, anoAtual, anoAtual + 1].map(a => `<option value="${a}">${a}</option>`).join('');
    selAno.value = escolhido;
    const ano = anoDecimoSelecionado();

    // Colaboradores CLT ainda ativos no ano.
    const selColab = document.getElementById('decColaborador');
    const colabAtual = selColab.value;
    const elegiveis = colaboradores.filter(c => c.contratacao === 'CLT' &&
        !(c.demitidoEm && c.demitidoEm.substring(0, 4) < ano));
    selColab.innerHTML = '<option value="">Selecione</option>' +
        elegiveis.map(c => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join('');
    selColab.value = colabAtual;
    refrescarControlesCustom(document.getElementById('formDecimo'));

    document.getElementById('decAnoTitulo').textContent = ano;

    // Agrupa por colaborador.
    const doAno = decimoLista.filter(d => d.ano === ano);
    const porColab = {};
    doAno.forEach(d => {
        porColab[d.colaboradorId] = porColab[d.colaboradorId] || { 1: null, 2: null };
        porColab[d.colaboradorId][d.parcela] = d;
    });
    const linhas = Object.keys(porColab)
        .map(id => ({ c: colaboradores.find(co => co.id === id) || { nome: 'Desconhecido' }, p: porColab[id] }))
        .sort((x, y) => (x.c.nome || '').localeCompare(y.c.nome || '', 'pt-BR', { sensitivity: 'base' }));

    const v = (d, campo) => (d ? d[campo] || 0 : 0);
    const tot = { c1: 0, e1: 0, c2: 0, e2: 0 };
    const moeda = n => (n ? formatarMoeda(n) : '<span class="text-slate-300">-</span>');
    document.getElementById('decTabela').innerHTML = linhas.length ? linhas.map(({ c, p }) => {
        const c1 = v(p[1], 'pagamentoContab'), e1 = v(p[1], 'pagamentoEspecie');
        const c2 = v(p[2], 'pagamentoContab'), e2 = v(p[2], 'pagamentoEspecie');
        tot.c1 += c1; tot.e1 += e1; tot.c2 += c2; tot.e2 += e2;
        const btn = (acao, icone, titulo, rotulo) => `<button type="button" class="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-600 hover:bg-slate-100" title="${titulo}" onclick="${acao}"><i class="fas ${icone}"></i> ${rotulo}</button>`;
        return `<tr class="border-t border-slate-100">
            <td class="px-4 py-3 font-medium text-slate-800">${esc(c.nome)}<div class="text-xs font-normal text-slate-400">${esc(c.empresa || '')}</div></td>
            <td class="px-4 py-3 text-slate-700">${moeda(c1)}</td><td class="px-4 py-3 text-slate-700">${moeda(e1)}</td>
            <td class="px-4 py-3 text-slate-700">${moeda(c2)}</td><td class="px-4 py-3 text-slate-700">${moeda(e2)}</td>
            <td class="px-4 py-3 font-semibold text-slate-900">${formatarMoeda(c1 + e1 + c2 + e2)}</td>
            <td class="px-4 py-3 text-right whitespace-nowrap">
                ${btn(`editarDecimo('${esc(p[1]?.colaboradorId || p[2].colaboradorId)}', 1)`, 'fa-pen', 'Editar a 1ª parcela', '1ª')}
                ${btn(`editarDecimo('${esc(p[1]?.colaboradorId || p[2].colaboradorId)}', 2)`, 'fa-pen', 'Editar a 2ª parcela', '2ª')}
                ${btn(`gerarRecibo13('${esc(p[1]?.colaboradorId || p[2].colaboradorId)}', 1)`, 'fa-receipt', 'Recibo da 1ª parcela (espécie)', '1ª')}
                ${btn(`gerarRecibo13('${esc(p[1]?.colaboradorId || p[2].colaboradorId)}', 2)`, 'fa-receipt', 'Recibo da 2ª parcela (espécie)', '2ª')}
            </td>
        </tr>`;
    }).join('') : '<tr><td colspan="7" class="px-4 py-8 text-center text-sm text-slate-400">Nenhum 13º lançado neste ano.</td></tr>';

    const totalGeral = tot.c1 + tot.e1 + tot.c2 + tot.e2;
    document.getElementById('decRodape').innerHTML = linhas.length ? `<tr class="border-t-2 border-slate-200 bg-slate-50 font-semibold text-slate-900">
        <td class="px-4 py-3">TOTAL</td>
        <td class="px-4 py-3">${formatarMoeda(tot.c1)}</td><td class="px-4 py-3">${formatarMoeda(tot.e1)}</td>
        <td class="px-4 py-3">${formatarMoeda(tot.c2)}</td><td class="px-4 py-3">${formatarMoeda(tot.e2)}</td>
        <td class="px-4 py-3">${formatarMoeda(totalGeral)}</td><td></td></tr>` : '';

    const card = (rotulo, valor, destaque) => `<div class="card p-4"><div class="text-xs font-medium uppercase tracking-wide text-slate-400">${rotulo}</div><div class="mt-1 text-xl font-bold ${destaque ? 'text-sepres-700' : 'text-slate-800'}">${formatarMoeda(valor)}</div></div>`;
    document.getElementById('decResumo').innerHTML =
        card('1ª parcela (nov)', tot.c1 + tot.e1) + card('2ª parcela (dez)', tot.c2 + tot.e2) +
        card('Total em conta', tot.c1 + tot.c2) + card('Total geral do 13º', totalGeral, true);
}

// Ao mudar colaborador/ano/parcela: carrega o lançamento existente (edição) ou zera os valores.
function sincronizarFormDecimo() {
    const colabId = document.getElementById('decColaborador').value;
    const ano = anoDecimoSelecionado();
    const parcela = parseInt(document.getElementById('decParcela').value, 10);
    const existente = decimoLista.find(d => d.colaboradorId === colabId && d.ano === ano && d.parcela === parcela);
    document.getElementById('decEditId').value = existente ? existente.id : '';
    setMoeda(document.getElementById('decContab'), existente ? existente.pagamentoContab : 0);
    setMoeda(document.getElementById('decEspecie'), existente ? existente.pagamentoEspecie : 0);
    document.getElementById('formDecTitulo').textContent = existente ? 'Editar 13º' : 'Lançar 13º';
    document.getElementById('btnExcluirDecForm').style.display = existente ? '' : 'none';
    renderizarDecimoSomenteLista();
}

// Troca de ano reaplica a listagem sem mexer nos campos do formulário.
function renderizarDecimoSomenteLista() {
    const ano = anoDecimoSelecionado();
    if (document.getElementById('decAnoTitulo').textContent !== ano) renderizarDecimo();
}

function limparFormDecimo() {
    const ano = anoDecimoSelecionado();
    document.getElementById('formDecimo').reset();
    document.getElementById('decAno').value = ano;
    document.getElementById('decEditId').value = '';
    setMoeda(document.getElementById('decContab'), 0);
    setMoeda(document.getElementById('decEspecie'), 0);
    document.getElementById('formDecTitulo').textContent = 'Lançar 13º';
    document.getElementById('btnExcluirDecForm').style.display = 'none';
    refrescarControlesCustom(document.getElementById('formDecimo'));
}

function editarDecimo(colabId, parcela) {
    document.getElementById('decColaborador').value = colabId;
    document.getElementById('decParcela').value = String(parcela);
    refrescarControlesCustom(document.getElementById('formDecimo'));
    sincronizarFormDecimo();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function salvarDecimo(e) {
    e.preventDefault();
    const dados = {
        id: document.getElementById('decEditId').value,
        colaboradorId: document.getElementById('decColaborador').value,
        ano: anoDecimoSelecionado(),
        parcela: parseInt(document.getElementById('decParcela').value, 10),
        pagamentoContab: lerMoeda(document.getElementById('decContab')),
        pagamentoEspecie: lerMoeda(document.getElementById('decEspecie'))
    };
    if (!dados.colaboradorId) {
        notificar('Selecione o colaborador.', 'error');
        return;
    }
    try {
        const response = await fetch(`${API_URL}/decimo-terceiro`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(dados)
        });
        if (response.ok) {
            notificar('13º salvo com sucesso!', 'success');
            limparFormDecimo();
            await carregarDados();
        } else {
            const erro = await response.json().catch(() => ({}));
            notificar(erro.erro || 'Erro ao salvar o 13º', 'error');
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao salvar o 13º', 'error');
    }
}

async function excluirDecimo(id) {
    if (!await confirmar('Excluir este lançamento de 13º? Esta ação não pode ser desfeita.', { titulo: 'Excluir 13º', perigo: true, confirmar: 'Excluir' })) return;
    try {
        const response = await fetch(`${API_URL}/decimo-terceiro/${id}`, { method: 'DELETE' });
        if (response.ok) {
            notificar('13º excluído!', 'success');
            if (document.getElementById('decEditId').value === id) limparFormDecimo();
            await carregarDados();
        }
    } catch (error) {
        console.error('Erro:', error);
        notificar('Erro ao excluir o 13º', 'error');
    }
}

// Recibo do 13º: mesmo modelo do recibo em espécie, sem vale transporte.
function recibo13Html(d, c) {
    const rotuloParcela = d.parcela === 1 ? '1ª parcela' : '2ª parcela';
    return `
        ${logoReciboHtml()}
        <div class="text-center" style="margin-bottom: 1.5rem;"><h4 style="font-weight:bold;">RECIBO DE PAGAMENTO EM ESPÉCIE</h4></div>
        <p><strong>Nome:</strong> ${esc(c.nome)}</p>
        <p><strong>CPF:</strong> ${esc(c.cpf)}</p>
        <p><strong>Pagamento em espécie:</strong> R$ ${numeroBR(d.pagamentoEspecie || 0)}</p>
        <p><strong>Data:</strong> ${new Date().toLocaleDateString('pt-BR')}</p>
        <p><strong>Mês:</strong> ${formatarMesAno(d.mes)}</p>
        <hr>
        <p>Recebi da empresa o valor acima descrito referente ao pagamento do 13º salário (${rotuloParcela}).</p>
        <br><br>
        <div class="text-center">
            <p>_______________________________________</p>
            <p>Assinatura do Colaborador</p>
        </div>`;
}

function gerarRecibo13(colabId, parcela) {
    const ano = anoDecimoSelecionado();
    const d = decimoLista.find(x => x.colaboradorId === colabId && x.ano === ano && x.parcela === parcela);
    const c = colaboradores.find(co => co.id === colabId);
    if (!d || !c) {
        notificar(`Não há 13º lançado na ${parcela}ª parcela para este colaborador.`, 'info');
        return;
    }
    if (!(d.pagamentoEspecie > 0)) {
        notificar(`A ${parcela}ª parcela não tem pagamento em espécie, então não há recibo a gerar.`, 'info');
        return;
    }
    document.getElementById('reciboEvaTitulo').textContent = `Recibo do 13º · ${parcela}ª parcela`;
    document.getElementById('reciboEvaConteudo').innerHTML = recibo13Html(d, c);
    abrirModal('modalReciboEva');
}

async function exportarDecimo() {
    const ano = anoDecimoSelecionado();
    const parcela = document.getElementById('decExportParcela').value;
    try {
        const resp = await fetch(`/api/exportar-13?ano=${encodeURIComponent(ano)}&parcela=${encodeURIComponent(parcela)}`);
        if (!resp.ok) {
            const erro = await resp.json().catch(() => ({}));
            notificar(erro.erro || 'Erro ao gerar a planilha do 13º.', 'info');
            return;
        }
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `13o_${parcela}a_parcela_${ano}.xlsx`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        notificar(`Planilha da ${parcela}ª parcela do 13º exportada!`, 'success');
    } catch (e) {
        notificar('Erro ao gerar a planilha do 13º.', 'info');
    }
}

// Painel do Dashboard: 13º pago na competência (novembro = 1ª parcela, dezembro = 2ª).
function renderizarPainelDecimo(fatia) {
    const painel = document.getElementById('painelDecimoMes');
    if (!painel) return;
    const mesNum = fatia.comp === 'todos' ? '' : fatia.comp.substring(5, 7);
    if (mesNum !== '11' && mesNum !== '12') { painel.style.display = 'none'; return; }

    const ids = new Set(fatia.colabs.map(c => c.id));
    const itens = decimoLista
        .filter(d => d.mes === fatia.comp && ids.has(d.colaboradorId))
        .map(d => ({ d, c: colaboradores.find(co => co.id === d.colaboradorId) || {} }));
    const soma = (lista, campo) => lista.reduce((t, { d }) => t + (d[campo] || 0), 0);
    const total = lista => soma(lista, 'pagamentoContab') + soma(lista, 'pagamentoEspecie');

    document.getElementById('decimoMesTitulo').textContent =
        `13º salário em ${formatarMesAno(fatia.comp)} · ${mesNum === '11' ? '1ª' : '2ª'} parcela`;
    document.getElementById('decimoMesQtd').textContent = itens.length ? `${itens.length} ${itens.length === 1 ? 'colaborador' : 'colaboradores'}` : '';

    const card = (rotulo, valor, destaque) => `<div class="rounded-xl border border-slate-200 p-3">
        <div class="text-xs font-medium uppercase tracking-wide text-slate-400">${rotulo}</div>
        <div class="mt-1 text-lg font-bold ${destaque ? 'text-sepres-700' : 'text-slate-800'}">${esc(formatarMoeda(valor))}</div></div>`;
    document.getElementById('decimoMesLista').innerHTML = itens.length
        ? card('Gerenciadora', total(itens.filter(x => x.c.empresa === 'Gerenciadora'))) +
          card('Engenharia', total(itens.filter(x => x.c.empresa === 'Engenharia'))) +
          card('Pago na contabilidade', soma(itens, 'pagamentoContab')) +
          card('Pago em espécie', soma(itens, 'pagamentoEspecie')) +
          card('Total geral', total(itens), true)
        : '<div class="col-span-full text-sm text-slate-400">Nenhum 13º lançado nesta competência.</div>';
    painel.style.display = 'block';
}
