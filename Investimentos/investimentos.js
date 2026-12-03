// Painel de investimentos: renda variável (ações, FIIs, ETFs, BDRs, cripto) e
// renda fixa (CDB, LCI, LCA, Tesouro Direto…).
//
// Uso numa nota:
//   ```dataviewjs
//   await dv.view("03-Areas/Financas/_scripts/investimentos")
//   ```
//
// Cada ativo é uma nota na pasta "Ativos", ao lado da nota do painel, com o tipo nas
// propriedades e as operações numa tabela "Operações". O painel junta tudo: resumo,
// tabelas por classe, evolução, resultado e distribuição. Clicar num ativo abre uma
// janela com as operações dele e um formulário para lançar a próxima.
//
// - Renda variável: cotações pelo plugin Stonks (Yahoo Finance); cripto vem em dólar
//   e é convertida para reais.
// - Renda fixa: valor "na curva" (pela taxa contratada), com CDI, Selic e IPCA do
//   Banco Central. Se o Banco Central não responder, usa as taxas de referência da
//   nota do painel.
// - IR: alíquotas e isenções vêm da tabela "Regras de IR" da nota do painel.

const obs = globalThis.app;
const stonks = obs?.plugins?.plugins?.stonks;
const api = stonks?.api;
const notaPainel = dv.current()?.file;
const CFG = Object.assign(
	{ pasta: notaPainel?.folder ? `${notaPainel.folder}/Ativos` : "Ativos" },
	typeof input === "object" && input ? input : {},
);
const raiz = dv.container;

// Sem o Stonks o painel funciona igual, só que sem cotações de renda variável.
const fonte = api ?? {
	getQuotes: async () => new Map(),
	getQuote: async () => null,
	getHistory: async () => null,
	refresh: async () => {},
	lastUpdated: () => null,
	onQuotes: () => () => {},
};

// ---------- tipos e regras ----------

// Renda variável. IR sobre o lucro na venda (pessoa física, operações comuns) e a
// isenção mensal por total vendido. Os valores reais vêm da tabela "Regras de IR".
const REGRAS_PADRAO = {
	"Ação": { ir: 15, isencao: 20000 },
	"FII": { ir: 20, isencao: 0 },
	"ETF": { ir: 15, isencao: 0 },
	"BDR": { ir: 15, isencao: 0 },
	"Cripto": { ir: 15, isencao: 35000 },
	"Outro": { ir: 15, isencao: 0 },
};
const NOMES_TIPOS = Object.keys(REGRAS_PADRAO);
const GRUPO_ISENCAO = { "Ação": "ações", "Cripto": "cripto" };

// Renda fixa: tabela regressiva pelo tempo de cada aplicação (dias corridos).
const FAIXAS_RF_PADRAO = [
	{ limite: 180, ir: 22.5 },
	{ limite: 360, ir: 20 },
	{ limite: 720, ir: 17.5 },
	{ limite: Infinity, ir: 15 },
];
// Usadas só quando o Banco Central não responde (% ao ano).
const REFERENCIA_PADRAO = { CDI: 14.15, Selic: 14.25, IPCA: 4.5 };

let REGRAS = structuredClone(REGRAS_PADRAO);
let FAIXAS_RF = FAIXAS_RF_PADRAO;
let REFERENCIA = { ...REFERENCIA_PADRAO };

const TIPOS_RF = {
	"CDB": { indexador: "CDI", isento: false },
	"LCI": { indexador: "CDI", isento: true },
	"LCA": { indexador: "CDI", isento: true },
	"LC": { indexador: "CDI", isento: false },
	"Tesouro Selic": { indexador: "Selic", isento: false },
	"Tesouro Prefixado": { indexador: "Prefixado", isento: false },
	"Tesouro IPCA+": { indexador: "IPCA", isento: false },
	"Debênture": { indexador: "CDI", isento: false },
	"CRI": { indexador: "CDI", isento: true },
	"CRA": { indexador: "CDI", isento: true },
	"Outro RF": { indexador: "CDI", isento: false },
};
const NOMES_TIPOS_RF = Object.keys(TIPOS_RF);
const INDEXADORES = {
	CDI: { rotulo: "% do CDI", padrao: 100 },
	Selic: { rotulo: "% da Selic", padrao: 100 },
	Prefixado: { rotulo: "% ao ano", padrao: null },
	IPCA: { rotulo: "% ao ano + IPCA", padrao: null },
};
// IOF sobre o rendimento nos primeiros 29 dias (% por dia corrido).
const IOF = [96, 96, 93, 90, 86, 83, 80, 76, 73, 70, 66, 63, 60, 56, 53, 50, 46, 43, 40, 36, 33, 30, 26, 23, 20, 16, 13, 10, 6, 3];

const CLASSES = ["Renda variável", "Cripto", "Renda fixa"];
const classeDe = (a) => (a.classe === "rf" ? "Renda fixa" : a.tipo === "Cripto" ? "Cripto" : "Renda variável");

// Criptos que o Yahoo cota como "<código>-USD" (o Yahoo não tem pares em reais).
// Outras moedas: escreva o símbolo do Yahoo direto, ex. "SUI20947-USD".
const CRIPTOS = new Set([
	"BTC", "ETH", "SOL", "XRP", "ADA", "BNB", "DOGE", "USDT", "USDC", "LTC",
	"DOT", "AVAX", "LINK", "TRX", "SHIB", "BCH", "XLM", "ATOM", "NEAR",
]);

// Códigos terminados em 11 podem ser ETF, FII ou unit de empresa. Os que não estão
// nestas listas são tratados como FII; dá para corrigir o tipo na janela do ativo.
const ETFS = new Set([
	"BOVA11", "BOVV11", "BOVB11", "BOVX11", "XBOV11", "BBOV11", "PIBB11", "BRAX11", "SMAL11", "SMAC11",
	"DIVO11", "DIVD11", "FIND11", "MATB11", "ISUS11", "ECOO11", "IVVB11", "SPXI11", "SPXB11", "NASD11",
	"ACWI11", "WRLD11", "EURP11", "XINA11", "TECK11", "GOLD11", "HASH11", "QBTC11", "BITH11", "BITI11",
	"ETHE11", "QETH11", "DEFI11", "NFTS11", "AGRI11", "FIXA11", "IMAB11", "IMBB11", "IRFM11", "B5P211",
	"B5MB11", "IB5M11", "LFTS11", "NTNS11", "USDB11",
]);
const UNITS = new Set([
	"TAEE11", "SANB11", "KLBN11", "ENGI11", "ALUP11", "BPAC11", "SAPR11", "IGTI11", "BRBI11", "CPLE11",
	"RNEW11", "PPLA11",
]);

function classificar(nome, sym) {
	if (CRIPTOS.has(nome) || /-USD$/.test(sym)) return "Cripto";
	const m = nome.match(/^[A-Z0-9]{4}(\d{1,2})$/);
	if (!m) return "Outro";
	const n = Number(m[1]);
	if ([32, 33, 34, 35, 39].includes(n)) return "BDR";
	if (n === 11) return ETFS.has(nome) ? "ETF" : UNITS.has(nome) ? "Ação" : "FII";
	if (n >= 3 && n <= 8) return "Ação";
	return "Outro";
}

const PERIODOS = [
	{ rotulo: "1M", dias: 30 },
	{ rotulo: "3M", dias: 91 },
	{ rotulo: "6M", dias: 182 },
	{ rotulo: "1A", dias: 365 },
	{ rotulo: "Tudo", dias: null },
];
let periodo = "Tudo";
let periodoProventos = "12M";
let distribuirPor = "ativo";

// Filtro do painel: "tudo", "tipo:FII" ou "classe:Renda fixa". Fica lembrado neste aparelho.
let filtro = "tudo";
try {
	filtro = localStorage.getItem("inv-filtro") || "tudo";
} catch {
	filtro = "tudo";
}
const nomeDoFiltro = (f) => f.slice(f.indexOf(":") + 1);
const passaNoFiltro = (a, f = filtro) =>
	f === "tudo" || (f.startsWith("tipo:") ? a.tipo === nomeDoFiltro(f) : classeDe(a) === nomeDoFiltro(f));
// Cor de cada tipo (pizza "por tipo") e de cada ativo, um tom da cor do tipo dele
// (tabelas e pizza "por ativo").
let CORES_TIPO = new Map();
let CORES_ATIVO = new Map();

// ---------- formatação ----------

const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const moedaSinal = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", signDisplay: "exceptZero" });
const moedaInteira = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const pctSinal = new Intl.NumberFormat("pt-BR", {
	style: "percent",
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
	signDisplay: "exceptZero",
});
const pctPeso = new Intl.NumberFormat("pt-BR", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
const compacto = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 2 });
const qtdFmt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 8 });
const numeroTabela = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 8 });
const numeroCentavos = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const taxaFmt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 });
const eixo = (v) => (Math.abs(v) >= 100000 ? `R$ ${compacto.format(v)}` : moedaInteira.format(v));
// Preço unitário sempre em centavos, com 2 casas.
const precoUnit = (v) => moeda.format(v);
// Sugestão no campo de preço: a cotação de agora, do jeito que se digita. Abaixo de um
// centavo (moedas bem baratas) fica com dígitos significativos para não virar zero.
const precoDigitado = (v) => (Math.abs(v) >= 0.01 ? numeroCentavos.format(v) : numeroTabela.format(Number(v.toPrecision(4))));
// Preço em outra moeda (cripto em dólar), também com 2 casas.
const FORMATOS_MOEDA = new Map();
function precoEm(v, cod) {
	if (!FORMATOS_MOEDA.has(cod)) {
		try {
			FORMATOS_MOEDA.set(cod, new Intl.NumberFormat("pt-BR", { style: "currency", currency: cod }));
		} catch {
			FORMATOS_MOEDA.set(cod, { format: (x) => `${cod} ${numeroCentavos.format(x)}` });
		}
	}
	return FORMATOS_MOEDA.get(cod).format(v);
}
const nomeMoeda = (cod) => ({ USD: "dólar", EUR: "euro", GBP: "libra" })[cod] ?? cod;
// Centavo para baixo conta como zero (evita "+R$ 0,00" colorido).
const centavos = (v) => (Math.abs(v) < 0.005 ? 0 : v);

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MESES_LONGOS = [
	"janeiro", "fevereiro", "março", "abril", "maio", "junho",
	"julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];
const pad = (n) => String(n).padStart(2, "0");
const esc = (s) =>
	String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
const chaveDia = (ms) => {
	const d = new Date(ms);
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const hoje = () => chaveDia(Date.now());
const diaMes = (k) => `${k.slice(8, 10)}/${k.slice(5, 7)}`;
const mesAno = (k) => `${MESES[+k.slice(5, 7) - 1]}/${k.slice(2, 4)}`;
const dataLonga = (k) => `${k.slice(8, 10)}/${k.slice(5, 7)}/${k.slice(0, 4)}`;
const sentido = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
const seta = (v) => (v > 0 ? "▲ " : v < 0 ? "▼ " : "");
const porData = (a, b) => a.data.localeCompare(b.data) || a.linha - b.linha;
const listaNomes = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}` : xs[0] ?? "");
const nomeArquivo = (nome) => nome.replace(/[\\/:*?"<>|#^[\]]/g, "-").trim();

// Datas como texto "AAAA-MM-DD", contadas em UTC para não sofrer com horário de verão.
const utc = (dia) => Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7) - 1, +dia.slice(8, 10));
const diaDe = (ms) => new Date(ms).toISOString().slice(0, 10);
const somarDias = (dia, n) => diaDe(utc(dia) + n * 864e5);
const diaUtil = (dia) => ![0, 6].includes(new Date(utc(dia)).getUTCDay());
const diasCorridos = (de, ate) => Math.round((utc(ate) - utc(de)) / 864e5);
function diasUteis(de, ate) {
	const out = [];
	for (let d = de; d < ate; d = somarDias(d, 1)) if (diaUtil(d)) out.push(d);
	return out;
}
// Dias úteis estritamente entre dois dias (sem feriados, só fins de semana).
function diasUteisEntre(de, ate) {
	let n = 0;
	for (let d = somarDias(de, 1); d < ate; d = somarDias(d, 1)) if (diaUtil(d)) n++;
	return n;
}
const proximoMes = (mes) => {
	const [a, m] = mes.split("-").map(Number);
	return m === 12 ? `${a + 1}-01` : `${a}-${pad(m + 1)}`;
};
const diasNoMes = (mes) => new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 0)).getUTCDate();

function regraTexto(tipo) {
	const r = REGRAS[tipo] ?? REGRAS.Outro;
	if (!(r.isencao > 0)) return "sem isenção";
	return `isento se o total vendido em ${GRUPO_ISENCAO[tipo] ?? tipo} no mês for até ${moedaInteira.format(r.isencao)}`;
}
const aliquotaRF = (dias) => (FAIXAS_RF.find((f) => dias <= f.limite) ?? FAIXAS_RF[FAIXAS_RF.length - 1]).ir;
const regraRFTexto = (a) =>
	a.isento
		? "isento de IR"
		: `IR regressivo: ${FAIXAS_RF.map((f) => `${taxaFmt.format(f.ir)}%`).join(" → ")} conforme o tempo de cada aplicação`;
function rentabilidadeTexto(a) {
	const t = taxaFmt.format(a.taxa);
	if (a.indexador === "CDI") return `${t}% do CDI`;
	if (a.indexador === "Selic") return a.taxa === 100 ? "Selic" : `${t}% da Selic`;
	if (a.indexador === "Prefixado") return `${t}% a.a.`;
	return `IPCA + ${t}%`;
}

// ---------- leitura de tabelas e propriedades ----------

// Aceita "1.234,56", "R$ 120,50", "0,0015" e "120.50". Sem vírgula, "1.000" é mil
// e "0.001" é um milésimo.
function numero(texto) {
	let t = String(texto ?? "").replace(/R\$|%|\s/g, "");
	if (!t) return NaN;
	if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
	else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
	return Number(t);
}

// Aceita "2026-05-05" e "05/05/2026".
function lerData(texto) {
	const t = String(texto ?? "").trim();
	let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
	if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
	m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
	if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
	return null;
}

// Código da B3 vira o símbolo do Yahoo (BOVA11 -> BOVA11.SA, PETR4F -> PETR4.SA)
// e cripto vira o par em dólar (BTC -> BTC-USD). Qualquer coisa com ponto, hífen,
// ^ ou = já é um símbolo do Yahoo e passa direto.
function simbolo(ticker) {
	const t = String(ticker).toUpperCase().replace(/\s/g, "");
	if (CRIPTOS.has(t)) return { sym: `${t}-USD`, nome: t };
	if (/[.\-^=]/.test(t)) return { sym: t, nome: t.replace(/-USD$/, "") };
	const b3 = t.match(/^([A-Z0-9]{4}\d{1,2})F?$/);
	return b3 ? { sym: `${b3[1]}.SA`, nome: b3[1] } : { sym: t, nome: t };
}

function lerFrontmatter(texto) {
	const m = texto.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	const fm = {};
	for (const linha of m ? m[1].split(/\r?\n/) : []) {
		const kv = linha.match(/^([\w-]+):\s*(.*)$/);
		if (kv) fm[kv[1].toLowerCase()] = kv[2].trim().replace(/^["']|["']$/g, "");
	}
	return fm;
}

function definirFrontmatter(texto, valores) {
	const m = texto.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	const linhas = m ? m[1].split(/\r?\n/) : [];
	for (const [chave, valor] of Object.entries(valores)) {
		const i = linhas.findIndex((l) => l.startsWith(`${chave}:`));
		if (valor == null || valor === "") {
			if (i >= 0) linhas.splice(i, 1);
		} else if (i >= 0) linhas[i] = `${chave}: ${valor}`;
		else linhas.push(`${chave}: ${valor}`);
	}
	const novo = `---\n${linhas.join("\n")}\n---`;
	return m ? texto.replace(m[0], () => novo) : `${novo}\n${texto}`;
}

const celulas = (linha) =>
	linha
		.trim()
		.replace(/^\||\|$/g, "")
		.split("|")
		.map((c) => c.trim());

// Índices das linhas da primeira tabela da seção cujo título contém `chave`.
function tabelaDaSecao(linhas, chave) {
	let ini = -1;
	let fim = linhas.length;
	for (let i = 0; i < linhas.length; i++) {
		const t = linhas[i].trim().match(/^#{1,6}\s+(.*)$/);
		if (!t) continue;
		if (ini >= 0) {
			fim = i;
			break;
		}
		if (semAcento(t[1]).includes(chave)) ini = i;
	}
	const tabela = [];
	if (ini >= 0) for (let i = ini + 1; i < fim; i++) if (linhas[i].trim().startsWith("|")) tabela.push(i);
	return { ini, tabela };
}

// Linhas de dados (sem cabeçalho e separador) e o cabeçalho normalizado.
function lerTabela(linhas, chave) {
	const { tabela } = tabelaDaSecao(linhas, chave);
	if (!tabela.length) return { cab: [], linhas: [] };
	const cab = celulas(linhas[tabela[0]]).map(semAcento);
	const dados = tabela
		.slice(1)
		.map((i) => ({ i, c: celulas(linhas[i]) }))
		.filter(({ c }) => !c.every((x) => /^:?-*:?$/.test(x)));
	return { cab, linhas: dados };
}

const coluna = (cab, nomes) => cab.findIndex((c) => nomes.some((n) => c.startsWith(n)));
const COLUNAS_RV = {
	data: ["data"],
	tipo: ["tipo", "operacao"],
	qtd: ["qtd", "quant"],
	preco: ["preco", "valor"],
	taxas: ["taxa", "custo"],
};
const COLUNAS_RF = {
	data: ["data"],
	tipo: ["tipo", "operacao"],
	valor: ["valor", "montante"],
};

// Regras de IR e taxas de referência da nota do painel.
function lerConfiguracao(texto) {
	const linhas = texto.split("\n");
	REGRAS = structuredClone(REGRAS_PADRAO);
	FAIXAS_RF = FAIXAS_RF_PADRAO;
	REFERENCIA = { ...REFERENCIA_PADRAO };
	const faixas = [];
	for (const { c } of lerTabela(linhas, "regras de ir").linhas) {
		const rotulo = semAcento(c[0]);
		const ir = numero(c[1]);
		if (!Number.isFinite(ir)) continue;
		const tipo = NOMES_TIPOS.find((t) => semAcento(t) === rotulo);
		if (tipo) REGRAS[tipo] = { ir, isencao: numero(c[2]) || 0 };
		else if (rotulo.startsWith("renda fixa")) {
			const numeros = rotulo.match(/\d+/g);
			faixas.push({ limite: rotulo.includes("acima") || !numeros ? Infinity : Number(numeros[numeros.length - 1]), ir });
		}
	}
	if (faixas.length) FAIXAS_RF = faixas.sort((a, b) => a.limite - b.limite);
	for (const { c } of lerTabela(linhas, "taxas de referencia").linhas) {
		const chave = Object.keys(REFERENCIA).find((k) => semAcento(k) === semAcento(c[0]));
		const v = numero(c[1]);
		if (chave && Number.isFinite(v)) REFERENCIA[chave] = v;
	}
}

// ---------- notas dos ativos ----------

function lerOperacoesRV(texto) {
	const todas = texto.split("\n");
	const { cab, linhas } = lerTabela(todas, "operacoes");
	const idx = Object.fromEntries(Object.entries(COLUNAS_RV).map(([k, nomes]) => [k, coluna(cab, nomes)]));
	const ops = [];
	const avisos = [];
	for (const { i, c } of linhas) {
		const campo = (k) => (idx[k] >= 0 ? (c[idx[k]] ?? "") : "");
		const op = {
			linha: i,
			bruta: todas[i],
			data: lerData(campo("data")),
			tipo: /^(v|venda|sell)/.test(semAcento(campo("tipo"))) ? "venda" : "compra",
			qtd: numero(campo("qtd")),
			preco: numero(campo("preco")),
			taxas: numero(campo("taxas")) || 0,
		};
		if (!op.data || !(op.qtd > 0) || !(op.preco > 0)) {
			avisos.push(`linha ${i + 1} ignorada: confira data, quantidade e preço.`);
			continue;
		}
		ops.push(op);
	}
	return { ops, avisos };
}

function lerOperacoesRF(texto) {
	const todas = texto.split("\n");
	const { cab, linhas } = lerTabela(todas, "operacoes");
	const idx = Object.fromEntries(Object.entries(COLUNAS_RF).map(([k, nomes]) => [k, coluna(cab, nomes)]));
	const ops = [];
	const avisos = [];
	for (const { i, c } of linhas) {
		const campo = (k) => (idx[k] >= 0 ? (c[idx[k]] ?? "") : "");
		const op = {
			linha: i,
			bruta: todas[i],
			data: lerData(campo("data")),
			tipo: /^(r|resgate|v|venda|saque)/.test(semAcento(campo("tipo"))) ? "resgate" : "aplicacao",
			valor: numero(campo("valor")),
		};
		if (!op.data || !(op.valor > 0)) {
			avisos.push(`linha ${i + 1} ignorada: confira data e valor.`);
			continue;
		}
		ops.push(op);
	}
	return { ops, avisos };
}

const tipoValido = (texto) => NOMES_TIPOS.find((t) => semAcento(t) === semAcento(texto));
const tipoValidoRF = (texto) => NOMES_TIPOS_RF.find((t) => semAcento(t) === semAcento(texto));
const indexadorValido = (texto) => Object.keys(INDEXADORES).find((k) => semAcento(k) === semAcento(texto));
const sim = (texto) => /^(true|sim|s|yes)$/i.test(String(texto ?? "").trim());

function montarAtivo(arquivo, texto) {
	const fm = lerFrontmatter(texto);
	const exemplo = sim(fm.exemplo);
	if (semAcento(fm.classe).includes("fixa") || tipoValidoRF(fm.tipo)) {
		const nome = fm.nome || arquivo.basename;
		const tipo = tipoValidoRF(fm.tipo) ?? "Outro RF";
		const indexador = indexadorValido(fm.indexador) ?? TIPOS_RF[tipo].indexador;
		const avisos = [];
		let taxa = numero(fm.taxa);
		if (!Number.isFinite(taxa)) {
			taxa = INDEXADORES[indexador].padrao ?? 0;
			if (INDEXADORES[indexador].padrao == null) avisos.push(`${nome}: informe a taxa contratada (% ao ano).`);
		}
		const { ops, avisos: a } = lerOperacoesRF(texto);
		for (const op of ops) Object.assign(op, { nome, arquivo });
		return {
			classe: "rf",
			arquivo,
			sym: `rf:${arquivo.path}`,
			nome,
			tipo,
			indexador,
			taxa,
			vencimento: lerData(fm.vencimento),
			isento: fm.isento_ir ? sim(fm.isento_ir) : TIPOS_RF[tipo].isento,
			exemplo,
			ops: ops.sort(porData),
			avisos: [...avisos, ...a.map((x) => `${nome}: ${x}`)],
		};
	}
	const { sym, nome } = simbolo(fm.ticker || arquivo.basename);
	const tipo = tipoValido(fm.tipo) ?? classificar(nome, sym);
	const irNota = numero(fm.ir_venda);
	const { ops, avisos } = lerOperacoesRV(texto);
	for (const op of ops) Object.assign(op, { sym, nome, arquivo });
	return {
		classe: "rv",
		arquivo,
		sym,
		nome,
		tipo,
		ir: Number.isFinite(irNota) ? irNota : REGRAS[tipo].ir,
		exemplo,
		ops: ops.sort(porData),
		avisos: avisos.map((a) => `${nome}: ${a}`),
	};
}

// Preço médio: compras somam ao custo; vendas tiram custo pelo preço médio e
// o que sobra vira lucro realizado.
function aplicar(estado, op, avisos) {
	const p = estado.get(op.sym) ?? { qtd: 0, custo: 0, realizado: 0 };
	if (op.tipo === "compra") {
		p.qtd += op.qtd;
		p.custo += op.qtd * op.preco + op.taxas;
	} else {
		if (op.qtd > p.qtd + 1e-9) {
			avisos?.push(
				`${op.nome}: venda de ${qtdFmt.format(op.qtd)} em ${dataLonga(op.data)}, mas só havia ${qtdFmt.format(p.qtd)}.`,
			);
		}
		const q = Math.min(op.qtd, p.qtd);
		const medio = p.qtd > 0 ? p.custo / p.qtd : 0;
		p.realizado += q * op.preco - op.taxas - q * medio;
		p.custo -= q * medio;
		p.qtd -= q;
		if (p.qtd < 1e-9) {
			p.qtd = 0;
			p.custo = 0;
		}
	}
	estado.set(op.sym, p);
}

function posicaoDe(ativo, avisos) {
	const estado = new Map();
	for (const op of [...ativo.ops].sort(porData)) aplicar(estado, op, avisos);
	return estado.get(ativo.sym) ?? { qtd: 0, custo: 0, realizado: 0 };
}

async function lerAtivos() {
	const arquivos = obs.vault
		.getMarkdownFiles()
		.filter((f) => f.path.startsWith(`${CFG.pasta}/`))
		.sort((a, b) => a.path.localeCompare(b.path));
	const porSimbolo = new Map();
	const avisos = [];
	for (const arquivo of arquivos) {
		const a = montarAtivo(arquivo, await obs.vault.read(arquivo));
		avisos.push(...a.avisos);
		const outro = porSimbolo.get(a.sym);
		if (outro) {
			avisos.push(`${a.nome} aparece em duas notas (${outro.arquivo.basename} e ${arquivo.basename}); juntei as operações.`);
			outro.ops.push(...a.ops);
			outro.ops.sort(porData);
		} else {
			porSimbolo.set(a.sym, a);
		}
	}
	const ativos = [...porSimbolo.values()];
	for (const a of ativos) if (a.classe === "rv") a.pos = posicaoDe(a, avisos);
	// Nas tabelas, os ativos aparecem na ordem da primeira operação.
	ativos.sort((a, b) => (a.ops[0]?.data ?? "9999").localeCompare(b.ops[0]?.data ?? "9999") || a.nome.localeCompare(b.nome));
	return { ativos, avisos };
}

// ---------- renda fixa ----------

// Séries do Banco Central (SGS): 12 = CDI diário, 11 = Selic diária, 433 = IPCA mensal.
const CACHE_BCB = (globalThis.__investimentosBCB3 ??= new Map());
const VALIDADE_BCB = 6 * 3600e3;
const ESPERA_ERRO_BCB = 10 * 60e3;

// Yahoo e Banco Central não aceitam pedidos de uma página comum (CORS). Dentro do
// Dataview o requestUrl do Obsidian não está à mão, então no computador o pedido sai
// pelo módulo https do próprio Obsidian (Electron). No celular sobra o fetch.
function moduloDoObsidian(nome) {
	try {
		return globalThis.require?.(nome) ?? null;
	} catch {
		return null;
	}
}
const comoBaixar = () =>
	moduloDoObsidian("obsidian")?.requestUrl ? "obsidian" : moduloDoObsidian("https")?.get ? "https" : "fetch";

// `comoTexto` devolve o corpo sem ler como JSON (RSS das notícias).
function baixarViaHttps(url, redirecionamentos = 3, comoTexto = false) {
	const https = moduloDoObsidian("https");
	return new Promise((resolver, falhar) => {
		const aceita = comoTexto ? "application/rss+xml, application/xml, text/xml, */*" : "application/json";
		const pedido = https.get(url, { headers: { "User-Agent": "Mozilla/5.0", Accept: aceita } }, (resposta) => {
			const status = resposta.statusCode ?? 0;
			if (status >= 300 && status < 400 && resposta.headers.location && redirecionamentos > 0) {
				resposta.resume();
				baixarViaHttps(new URL(resposta.headers.location, url).toString(), redirecionamentos - 1, comoTexto).then(resolver, falhar);
				return;
			}
			if (status !== 200) {
				resposta.resume();
				falhar(new Error(`HTTP ${status}`));
				return;
			}
			let corpo = "";
			resposta.setEncoding("utf8");
			resposta.on("data", (parte) => (corpo += parte));
			resposta.on("end", () => {
				if (comoTexto) {
					resolver(corpo);
					return;
				}
				try {
					resolver(JSON.parse(corpo));
				} catch {
					falhar(new Error("a resposta não veio em JSON"));
				}
			});
		});
		pedido.on("error", falhar);
		pedido.setTimeout(30000, () => pedido.destroy(new Error("tempo esgotado")));
	});
}

async function baixarJSON(url) {
	const modo = comoBaixar();
	if (modo === "obsidian") {
		return (await moduloDoObsidian("obsidian").requestUrl({ url, headers: { Accept: "application/json" } })).json;
	}
	if (modo === "https") return baixarViaHttps(url);
	const r = await fetch(url, { headers: { Accept: "application/json" } });
	if (!r.ok) throw new Error(`HTTP ${r.status}`);
	return r.json();
}

async function baixarTexto(url) {
	const modo = comoBaixar();
	if (modo === "obsidian") return (await moduloDoObsidian("obsidian").requestUrl({ url })).text;
	if (modo === "https") return baixarViaHttps(url, 3, true);
	const r = await fetch(url);
	if (!r.ok) throw new Error(`HTTP ${r.status}`);
	return r.text();
}

// Pede a série em pedaços de até dois anos, do mais novo para o mais velho: consultas
// longas às vezes demoram demais ou voltam com erro. Cada pedaço tenta até três vezes;
// se um pedaço antigo falhar, fica o que já veio e `desde` diz de quando em diante.
async function baixarSerieBCB(codigo, ini, fim) {
	const br = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
	const pedacos = [];
	for (let de = ini; de <= fim; de = somarDias(pedacos[pedacos.length - 1][1], 1)) {
		pedacos.push([de, [somarDias(de, 730), fim].sort()[0]]);
	}
	const partes = [];
	let desde = fim;
	for (const [de, ate] of pedacos.reverse()) {
		const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${codigo}/dados?formato=json&dataInicial=${br(de)}&dataFinal=${br(ate)}`;
		let json;
		try {
			for (let tentativa = 1; ; tentativa++) {
				try {
					json = await baixarJSON(url);
					// Um trecho sem nada publicado (o mês corrente do IPCA) volta como {"erro":{}}.
					if (Array.isArray(json) || (json?.erro && !Object.keys(json.erro).length)) break;
					throw new Error("resposta inesperada");
				} catch (erro) {
					// Hoje o trecho vazio volta como HTTP 404 ("Value(s) not found"): não é falha.
					if (/\b404\b/.test(String(erro?.message ?? "") + String(erro?.status ?? ""))) {
						json = [];
						break;
					}
					if (tentativa === 3) throw erro;
					await new Promise((r) => setTimeout(r, 2000 * tentativa));
				}
			}
		} catch (erro) {
			if (!partes.length) throw erro;
			console.warn("investimentos: Banco Central não mandou o trecho", codigo, de, ate, erro);
			break;
		}
		partes.unshift(Array.isArray(json) ? json : []);
		desde = de;
	}
	return { linhas: partes.flat(), desde };
}

// `insistir` tenta de novo na hora mesmo logo depois de uma falha (o gráfico grande,
// que a pessoa abriu de propósito); o resto espera alguns minutos.
async function serieBCB(codigo, inicio, { insistir = false } = {}) {
	const chave = `inv-bcb-${codigo}`;
	const fim = hoje();
	let guardado = CACHE_BCB.get(chave);
	if (!guardado) {
		try {
			guardado = JSON.parse(localStorage.getItem(chave) ?? "null");
		} catch {
			guardado = null;
		}
	}
	if (guardado?.dados && guardado.inicio <= inicio && Date.now() - guardado.em < VALIDADE_BCB) return guardado.dados;
	if (guardado?.falhou && !insistir && Date.now() - guardado.falhou < ESPERA_ERRO_BCB) return guardado.dados ?? null;
	// Séries diárias aceitam no máximo 10 anos por consulta.
	const ini = codigo === 433 ? inicio : [inicio, somarDias(fim, -3650)].sort().pop();
	try {
		const { linhas, desde } = await baixarSerieBCB(codigo, ini, fim);
		// O IPCA vem por mês, e um pedaço que começa no meio do mês repete o mês da emenda.
		const dados = [
			...new Map(
				linhas
					.map((x) => [lerData(x.data), Number(x.valor) / 100])
					.filter(([d, v]) => d && Number.isFinite(v))
					.map(([d, v]) => [codigo === 433 ? d.slice(0, 7) : d, v]),
			),
		];
		const novo = { em: Date.now(), inicio: desde, dados };
		CACHE_BCB.set(chave, novo);
		try {
			localStorage.setItem(chave, JSON.stringify(novo));
		} catch {
			// Sem espaço ou sem acesso: fica só na memória.
		}
		return dados;
	} catch (erro) {
		console.warn("investimentos: Banco Central não respondeu", codigo, erro);
		CACHE_BCB.set(chave, { ...guardado, falhou: Date.now() });
		return guardado?.dados ?? null;
	}
}

// Tesouro Direto: taxas de venda do último dia publicado no Tesouro Transparente.
// O arquivo tem uns 15 MB, mas os dias mais novos vêm no topo: só o começo é lido e
// o resto da transferência é cortado. No celular o site não libera o acesso (CORS).
const PACOTE_TESOURO =
	"https://www.tesourotransparente.gov.br/ckan/api/3/action/package_show?id=taxas-dos-titulos-ofertados-pelo-tesouro-direto";
const CACHE_TESOURO = (globalThis.__investimentosTesouro1 ??= new Map());
const VALIDADE_TESOURO = 6 * 3600e3;
const LIMITE_TESOURO = 64 * 1024;
let motivoFalhaTesouro = "";

function baixarInicioViaHttps(url, limite, redirecionamentos = 3) {
	const https = moduloDoObsidian("https");
	return new Promise((resolver, falhar) => {
		let pronto = false;
		const pedido = https.get(url, { headers: { "User-Agent": "Mozilla/5.0" } }, (resposta) => {
			const status = resposta.statusCode ?? 0;
			if (status >= 300 && status < 400 && resposta.headers.location && redirecionamentos > 0) {
				pronto = true;
				resposta.resume();
				baixarInicioViaHttps(new URL(resposta.headers.location, url).toString(), limite, redirecionamentos - 1).then(
					resolver,
					falhar,
				);
				return;
			}
			if (status !== 200 && status !== 206) {
				pronto = true;
				resposta.resume();
				falhar(new Error(`HTTP ${status}`));
				return;
			}
			let texto = "";
			const terminar = (cortado) => {
				if (pronto) return;
				pronto = true;
				resolver({ texto, cortado });
				if (cortado) pedido.destroy();
			};
			resposta.setEncoding("latin1");
			resposta.on("data", (parte) => {
				texto += parte;
				if (texto.length >= limite) terminar(true);
			});
			resposta.on("end", () => terminar(false));
		});
		pedido.on("error", (erro) => {
			if (pronto) return;
			pronto = true;
			falhar(erro);
		});
		pedido.setTimeout(30000, () => pedido.destroy(new Error("tempo esgotado")));
	});
}

// Linhas "Tipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;…".
// Fica a linha mais recente de cada título, com a chave "tipo|vencimento".
function lerTaxasTesouro(texto, cortado) {
	const linhas = texto.split(/\r?\n/);
	if (cortado) linhas.pop();
	const cab = (linhas.shift() ?? "").split(";").map(semAcento);
	const col = (nome) => cab.indexOf(nome);
	const [iTipo, iVenc, iBase, iCompra, iVenda, iPU] = [
		"tipo titulo",
		"data vencimento",
		"data base",
		"taxa compra manha",
		"taxa venda manha",
		"pu venda manha",
	].map(col);
	if ([iTipo, iVenc, iBase, iVenda].some((i) => i < 0)) throw new Error("o arquivo de taxas mudou de formato");
	const mapa = new Map();
	for (const linha of linhas) {
		const c = linha.split(";");
		const vencimento = lerData(c[iVenc]);
		const data = lerData(c[iBase]);
		if (!vencimento || !data) continue;
		const chave = `${semAcento(c[iTipo])}|${vencimento}`;
		if (mapa.get(chave)?.data >= data) continue;
		mapa.set(chave, { data, taxaCompra: numero(c[iCompra]), taxaVenda: numero(c[iVenda]), puVenda: numero(c[iPU]) });
	}
	return [...mapa];
}

async function taxasTesouro() {
	const chave = "inv-tesouro";
	let guardado = CACHE_TESOURO.get(chave);
	if (!guardado) {
		try {
			guardado = JSON.parse(localStorage.getItem(chave) ?? "null");
		} catch {
			guardado = null;
		}
	}
	const anterior = guardado?.dados ? new Map(guardado.dados) : null;
	if (anterior && Date.now() - guardado.em < VALIDADE_TESOURO) return anterior;
	if (guardado?.falhou && Date.now() - guardado.falhou < ESPERA_ERRO_BCB) return anterior;
	if (!moduloDoObsidian("https")?.get) {
		motivoFalhaTesouro = "neste aparelho o site do Tesouro não deixa buscar; no computador funciona";
		return anterior;
	}
	try {
		const pacote = await baixarJSON(PACOTE_TESOURO);
		const recurso = pacote?.result?.resources?.find((r) => /csv/i.test(r.format ?? "") && r.url);
		if (!recurso) throw new Error("arquivo de taxas não encontrado");
		const { texto, cortado } = await baixarInicioViaHttps(recurso.url, LIMITE_TESOURO);
		const dados = lerTaxasTesouro(texto, cortado);
		if (!dados.length) throw new Error("arquivo de taxas vazio");
		const novo = { em: Date.now(), dados };
		CACHE_TESOURO.set(chave, novo);
		try {
			localStorage.setItem(chave, JSON.stringify(novo));
		} catch {
			// Sem espaço ou sem acesso: fica só na memória.
		}
		motivoFalhaTesouro = "";
		return new Map(dados);
	} catch (erro) {
		console.warn("investimentos: Tesouro Transparente não respondeu", erro);
		motivoFalhaTesouro = erro?.message || "sem resposta";
		CACHE_TESOURO.set(chave, { ...guardado, falhou: Date.now() });
		return anterior;
	}
}

// Tesouro Prefixado e IPCA+ (sem cupom) vendidos antes do vencimento: o valor na curva
// é trazido da taxa contratada para a taxa de venda do dia, pelos dias úteis que faltam.
const TIPOS_MERCADO = new Set(["Tesouro IPCA+", "Tesouro Prefixado"]);
function cotacaoTesouro(a, taxas) {
	if (!taxas || !TIPOS_MERCADO.has(a.tipo) || !a.vencimento) return null;
	const t = taxas.get(`${semAcento(a.tipo)}|${a.vencimento}`);
	return t && Number.isFinite(t.taxaVenda) ? t : null;
}
const razaoMercado = (a, t, ate) =>
	((1 + a.taxa / 100) / (1 + t.taxaVenda / 100)) ** (diasUteis(ate, a.vencimento).length / 252);
function mercadoRF(a, fator, taxas, ate) {
	const t = cotacaoTesouro(a, taxas);
	if (!t) return null;
	return { ...situacaoRF(a, fator, ate, null, razaoMercado(a, t, ate)), taxa: t.taxaVenda, data: t.data };
}

// Índice acumulado no início de cada dia, a partir de taxas diárias (decimais).
// Depois do último dia publicado, repete a última taxa nos dias úteis seguintes.
function criarAcumulador(diarias, mult) {
	const pontos = [];
	let indice = 1;
	for (const [dia, r] of diarias) {
		indice *= 1 + r * mult;
		pontos.push([dia, indice]);
	}
	const ultimo = diarias[diarias.length - 1];
	return (d) => {
		let lo = 0;
		let hi = pontos.length - 1;
		let pos = -1;
		while (lo <= hi) {
			const m = (lo + hi) >> 1;
			if (pontos[m][0] < d) {
				pos = m;
				lo = m + 1;
			} else hi = m - 1;
		}
		let i = pos >= 0 ? pontos[pos][1] : 1;
		if (ultimo && d > ultimo[0]) i *= (1 + ultimo[1] * mult) ** diasUteisEntre(ultimo[0], d);
		return i;
	};
}

// Nível do IPCA em cada dia: meses fechados acumulados e o mês corrente proporcional.
function criarIndiceIPCA(mensais, rPadrao, inicio) {
	const mapa = new Map(mensais);
	const niveis = new Map();
	let nivel = 1;
	const fim = proximoMes(hoje().slice(0, 7));
	for (let m = inicio.slice(0, 7); m <= fim; m = proximoMes(m)) {
		niveis.set(m, nivel);
		nivel *= 1 + (mapa.get(m) ?? rPadrao);
	}
	return (d) => {
		const mes = d.slice(0, 7);
		const r = mapa.get(mes) ?? rPadrao;
		return (niveis.get(mes) ?? 1) * (1 + r) ** ((Number(d.slice(8, 10)) - 1) / diasNoMes(mes));
	};
}

async function carregarIndices(rfs) {
	const inicio = rfs.flatMap((a) => a.ops.map((o) => o.data)).sort()[0];
	const usa = new Set(rfs.map((a) => a.indexador));
	const [cdi, selic, ipca] = await Promise.all([
		serieBCB(12, inicio),
		usa.has("Selic") ? serieBCB(11, inicio) : null,
		usa.has("IPCA") ? serieBCB(433, `${inicio.slice(0, 7)}-01`) : null,
	]);
	const anualParaDiaria = (aa) => (1 + aa / 100) ** (1 / 252) - 1;
	const calendario = cdi?.length ? cdi.map(([d]) => d).filter((d) => d >= inicio) : diasUteis(inicio, hoje());
	const constantes = (aa) => calendario.map((d) => [d, anualParaDiaria(aa)]);
	const diariasCDI = cdi?.length ? cdi : constantes(REFERENCIA.CDI);
	const diariasSelic = selic?.length ? selic : constantes(REFERENCIA.Selic);
	const rIPCA = ipca?.length ? ipca[ipca.length - 1][1] : (1 + REFERENCIA.IPCA / 100) ** (1 / 12) - 1;
	const nivelIPCA = criarIndiceIPCA(ipca ?? [], rIPCA, inicio);
	const memo = new Map();
	const acumulador = (chave, diarias, mult) => {
		if (!memo.has(chave)) memo.set(chave, criarAcumulador(diarias, mult));
		return memo.get(chave);
	};
	const prefixado = (t) => acumulador(`pre|${t}`, calendario.map((d) => [d, anualParaDiaria(t)]), 1);

	// Prefixado só usa o calendário de dias úteis; os outros dependem das séries.
	const doBanco = { CDI: cdi, Selic: selic, IPCA: ipca };
	const indicadores = ["CDI", "Selic", "IPCA"].filter((i) => usa.has(i));
	const faltando = indicadores.filter((i) => !doBanco[i]?.length);
	const ate = (i) => {
		const u = doBanco[i][doBanco[i].length - 1][0];
		return `${i} até ${u.length === 7 ? mesAno(`${u}-01`) : dataLonga(u)}`;
	};
	let descricao = "";
	if (faltando.length) {
		descricao = `O Banco Central não respondeu; usei as taxas de referência da nota (${faltando
			.map((i) => `${i} ${taxaFmt.format(REFERENCIA[i])}% a.a.`)
			.join(", ")}).`;
	} else if (indicadores.length) {
		descricao = `Banco Central: ${listaNomes(indicadores.map(ate))}; os dias seguintes repetem a última taxa publicada.`;
	}
	return {
		inicio,
		calendario,
		descricao,
		fator(a) {
			if (a.indexador === "Selic") {
				const A = acumulador(`selic|${a.taxa}`, diariasSelic, a.taxa / 100);
				return (de, ate) => A(ate) / A(de);
			}
			if (a.indexador === "Prefixado") {
				const A = prefixado(a.taxa);
				return (de, ate) => A(ate) / A(de);
			}
			if (a.indexador === "IPCA") {
				const A = prefixado(a.taxa);
				return (de, ate) => (nivelIPCA(ate) / nivelIPCA(de)) * (A(ate) / A(de));
			}
			const A = acumulador(`cdi|${a.taxa}`, diariasCDI, a.taxa / 100);
			return (de, ate) => A(ate) / A(de);
		},
	};
}

// Cada aplicação é um lote; resgates saem dos lotes mais antigos primeiro.
function lotesRF(a, fator, ate, avisos) {
	const lotes = [];
	let realizado = 0;
	for (const op of a.ops) {
		if (op.data > ate) break;
		if (op.tipo === "aplicacao") {
			lotes.push({ data: op.data, principal: op.valor });
			continue;
		}
		let resto = op.valor;
		while (resto > 0.005 && lotes.length) {
			const l = lotes[0];
			const v = l.principal * fator(l.data, op.data);
			if (v <= resto + 0.005) {
				realizado += v - l.principal;
				resto -= v;
				lotes.shift();
			} else {
				const f = resto / v;
				realizado += f * (v - l.principal);
				l.principal *= 1 - f;
				resto = 0;
			}
		}
		if (resto > 0.01) avisos?.push(`${a.nome}: resgate de ${moeda.format(op.valor)} em ${dataLonga(op.data)} é maior que o saldo.`);
	}
	return { lotes, realizado };
}

// `razao` leva o valor na curva ao preço de mercado (1 = na curva).
function situacaoRF(a, fator, ate, avisos, razao = 1) {
	const { lotes, realizado } = lotesRF(a, fator, ate, avisos);
	let valor = 0;
	let aplicado = 0;
	let imposto = 0;
	for (const l of lotes) {
		const v = l.principal * fator(l.data, ate) * razao;
		valor += v;
		aplicado += l.principal;
		const ganho = Math.max(0, v - l.principal);
		const dias = diasCorridos(l.data, ate);
		const iof = dias < 30 ? (ganho * IOF[Math.max(1, dias)]) / 100 : 0;
		imposto += iof + (a.isento ? 0 : ((ganho - iof) * aliquotaRF(dias)) / 100);
	}
	return { valor, aplicado, rendimento: valor - aplicado, imposto, liquido: valor - imposto, realizado };
}

// Quanto a renda fixa rende hoje pela curva: o valor no fim do dia menos o do começo.
// Fim de semana não rende.
function rendimentoDoDia(a, fator, dia) {
	if (!diaUtil(dia)) return 0;
	const amanha = somarDias(dia, 1);
	return lotesRF(a, fator, dia).lotes.reduce((s, l) => s + l.principal * (fator(l.data, amanha) - fator(l.data, dia)), 0);
}

// ---------- escrita nas notas ----------

const CABECALHO_RV = ["| Data       | Tipo   | Qtd | Preço | Taxas |", "| ---------- | ------ | --- | ----- | ----- |"];
const CABECALHO_RF = ["| Data       | Tipo      | Valor |", "| ---------- | --------- | ----- |"];

function linhaTabela(op, cab, colunas) {
	const valor = (c) => {
		const k = Object.keys(colunas).find((chave) => colunas[chave].some((n) => c.startsWith(n)));
		if (k === "data") return op.data;
		if (k === "tipo") return op.tipo === "aplicacao" ? "aplicação" : op.tipo;
		if (k === "qtd") return qtdFmt.format(op.qtd);
		if (k === "preco") return numeroTabela.format(op.preco);
		if (k === "taxas") return numeroTabela.format(op.taxas || 0);
		if (k === "valor") return numeroCentavos.format(op.valor);
		return "";
	};
	return `| ${cab.map(valor).join(" | ")} |`;
}

// Insere a operação na tabela, na posição da data.
function inserirOperacao(texto, op, rf) {
	const colunas = rf ? COLUNAS_RF : COLUNAS_RV;
	const padrao = rf ? CABECALHO_RF : CABECALHO_RV;
	const cabPadrao = celulas(padrao[0]).map(semAcento);
	const linhas = texto.split("\n");
	const { ini, tabela } = tabelaDaSecao(linhas, "operacoes");
	if (ini < 0) {
		return `${texto.replace(/\s*$/, "")}\n\n## Operações\n\n${padrao.join("\n")}\n${linhaTabela(op, cabPadrao, colunas)}\n`;
	}
	if (tabela.length < 2) {
		linhas.splice(ini + 1, 0, "", ...padrao, linhaTabela(op, cabPadrao, colunas));
		return linhas.join("\n");
	}
	const cab = celulas(linhas[tabela[0]]).map(semAcento);
	const iData = Math.max(0, coluna(cab, ["data"]));
	let pos = tabela[tabela.length - 1] + 1;
	for (const i of tabela.slice(2)) {
		const d = lerData(celulas(linhas[i])[iData]);
		if (d && d > op.data) {
			pos = i;
			break;
		}
	}
	linhas.splice(pos, 0, linhaTabela(op, cab, colunas));
	return linhas.join("\n");
}

function removerOperacao(texto, op) {
	const linhas = texto.split("\n");
	if (linhas[op.linha]?.trim() !== op.bruta.trim()) {
		throw new Error("A nota do ativo mudou enquanto a janela estava aberta. Feche e abra de novo.");
	}
	linhas.splice(op.linha, 1);
	return linhas.join("\n");
}

const linkPainel = () => `[[${notaPainel?.name ?? "investimentos"}]]`;

function notaRV(nome, tipo, op) {
	return [
		"---",
		`ticker: ${nome}`,
		`tipo: ${tipo}`,
		"---",
		`# ${nome}`,
		"",
		`Compras e vendas de ${nome}. Lance pelo painel em ${linkPainel()} ou edite a tabela aqui.`,
		"",
		"## Operações",
		"",
		...CABECALHO_RV,
		linhaTabela(op, celulas(CABECALHO_RV[0]).map(semAcento), COLUNAS_RV),
		"",
	].join("\n");
}

function notaRF(nome, dados, op) {
	return [
		"---",
		"classe: renda fixa",
		`tipo: ${dados.tipo}`,
		`indexador: ${dados.indexador}`,
		`taxa: ${taxaFmt.format(dados.taxa)}`,
		...(dados.vencimento ? [`vencimento: ${dados.vencimento}`] : []),
		"---",
		`# ${nome}`,
		"",
		`Aplicações e resgates de ${nome}. Lance pelo painel em ${linkPainel()} ou edite a tabela aqui.`,
		"",
		"## Operações",
		"",
		...CABECALHO_RF,
		linhaTabela(op, celulas(CABECALHO_RF[0]).map(semAcento), COLUNAS_RF),
		"",
	].join("\n");
}

// ---------- cotações de renda variável ----------

// Câmbio para reais: "USD" -> cotação de USDBRL=X.
const simboloCambio = (moedaOrigem) => `${moedaOrigem}BRL=X`;

function cotacaoEmReais(q, cambios) {
	if (!q || !q.currency || q.currency === "BRL") return q;
	const fx = cambios.get(simboloCambio(q.currency));
	if (!fx) return null;
	const price = q.price * fx.price;
	const previousClose = q.previousClose * (fx.previousClose || fx.price);
	// `origem` e `cambio` guardam o preço na moeda de origem e o câmbio, para separar
	// o que mexeu no valor em reais.
	return { ...q, currency: "BRL", price, previousClose, change: price - previousClose, origem: q, cambio: fx };
}

// O Stonks devolve a variação do último pregão: no fim de semana, em feriado ou antes
// da abertura, a cotação ainda traz a variação da sessão anterior. O histórico de 5
// dias (barras de 30 min) diz em que dia foi o último negócio de cada símbolo. Cripto
// negocia todo dia e fica de fora.
const negociaTodoDia = (sym) => /-USD$/.test(sym);
async function ultimosNegocios(simbolos) {
	const lista = simbolos.filter((s) => !negociaTodoDia(s));
	const historicos = await Promise.all(lista.map((s) => fonte.getHistory(s, "5d").catch(() => null)));
	return new Map(
		lista.map((s, i) => {
			const pontos = historicos[i]?.points;
			return [s, pontos?.length ? chaveDia(pontos[pontos.length - 1].time) : null];
		}),
	);
}
// Sem histórico, vale o calendário: bolsa e câmbio só negociam de segunda a sexta.
const negociouHoje = (sym, ultimo) => negociaTodoDia(sym) || (ultimo ? ultimo === hoje() : diaUtil(hoje()));

// Ativo cotado em outra moeda (cripto em dólar): o preço na moeda de origem e o câmbio,
// cada um com a variação de hoje, para ver qual dos dois mexeu no valor em reais.
function decomporMoeda(a, q, semNegocioHoje) {
	const { origem, cambio } = q;
	const qtd = a.pos.qtd;
	const P = origem.price;
	const P0 = origem.previousClose || P;
	const F = cambio.price;
	const F0 = cambio.previousClose || F;
	return {
		moeda: origem.currency,
		preco: P,
		diaPctOrigem: P / P0 - 1,
		cambio: F,
		diaPctCambio: F / F0 - 1,
		cambioSemNegocio: semNegocioHoje.has(simboloCambio(origem.currency)),
		diaAtivo: qtd * (P - P0) * F,
		diaCambio: qtd * P0 * (F - F0),
	};
}

// Converte cada fechamento pelo câmbio do mesmo dia (ou do último dia útil antes dele).
function historicoEmReais(h, historicosCambio) {
	if (!h || !h.currency || h.currency === "BRL") return h;
	const fx = historicosCambio.get(simboloCambio(h.currency));
	if (!fx?.points?.length) return null;
	const taxas = fx.points.map((p) => [chaveDia(p.time), p.close]);
	let j = 0;
	let taxa = taxas[0][1];
	const points = h.points.map((p) => {
		const dia = chaveDia(p.time);
		while (j < taxas.length && taxas[j][0] <= dia) taxa = taxas[j++][1];
		return { time: p.time, close: p.close * taxa };
	});
	return { ...h, currency: "BRL", points };
}

async function cotacaoAtual(sym) {
	const q = await fonte.getQuote(sym).catch(() => null);
	if (!q || !q.currency || q.currency === "BRL") return q;
	const fx = await fonte.getQuote(simboloCambio(q.currency)).catch(() => null);
	return fx ? cotacaoEmReais(q, new Map([[simboloCambio(q.currency), fx]])) : null;
}

// ---------- proventos ----------

// Dividendos, JCP e rendimentos de FII vêm do Yahoo Finance (eventos "div" do gráfico
// diário; o gráfico mensal perde pagamentos). Ver baixarJSON para o caminho da rede.
const CACHE_PROVENTOS = (globalThis.__investimentosProventos2 ??= new Map());
const VALIDADE_PROVENTOS = 12 * 3600e3;
let motivoFalhaProventos = "";

async function proventosYahoo(sym, inicio) {
	const chave = `inv-prov-${sym}`;
	let guardado = CACHE_PROVENTOS.get(chave);
	if (!guardado) {
		try {
			guardado = JSON.parse(localStorage.getItem(chave) ?? "null");
		} catch {
			guardado = null;
		}
	}
	if (guardado?.lista && guardado.inicio <= inicio && Date.now() - guardado.em < VALIDADE_PROVENTOS) return guardado.lista;
	if (guardado?.erro && Date.now() - guardado.em < ESPERA_ERRO_BCB) return guardado.lista ?? null;
	const de = Math.floor(utc(somarDias(inicio, -7)) / 1000);
	const ate = Math.floor(Date.now() / 1000) + 86400;
	try {
		const json = await baixarJSON(
			`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?period1=${de}&period2=${ate}&interval=1d&events=div`,
		);
		const r = json?.chart?.result?.[0];
		if (!r) throw new Error("resposta inesperada");
		const lista = Object.values(r.events?.dividends ?? {})
			.map((d) => ({ data: chaveDia(d.date * 1000), valor: d.amount, moeda: r.meta?.currency ?? "BRL" }))
			.filter((d) => Number.isFinite(d.valor) && d.valor > 0)
			.sort((a, b) => a.data.localeCompare(b.data));
		const novo = { em: Date.now(), inicio, lista };
		CACHE_PROVENTOS.set(chave, novo);
		try {
			localStorage.setItem(chave, JSON.stringify(novo));
		} catch {
			// Sem espaço ou sem acesso: fica só na memória.
		}
		return lista;
	} catch (erro) {
		console.warn("investimentos: proventos indisponíveis", sym, erro);
		motivoFalhaProventos = String(erro?.message ?? erro);
		CACHE_PROVENTOS.set(chave, { em: Date.now(), erro: true, inicio: guardado?.inicio, lista: guardado?.lista ?? null });
		return guardado?.lista ?? null;
	}
}

// Proventos anunciados na B3 (dados públicos da listagem de empresas e fundos): data
// com, data de pagamento e tipo, inclusive os que ainda vão ser pagos. A B3 mostra
// mais ou menos o último ano; o que for mais antigo vem do Yahoo.
const CLASSE_ISIN = { 3: "ACNOR", 4: "ACNPR", 5: "ACNPA", 6: "ACNPB", 7: "ACNPC", 8: "ACNPD", 11: "CDAM" };
const TIPO_PROVENTO = { "jrs cap proprio": "JCP", dividendo: "Dividendo", rendimento: "Rendimento", amortizacao: "Amortização" };

async function proventosB3(nome, tipo) {
	const m = nome.match(/^([A-Z0-9]{4})(\d{1,2})$/);
	if (!m || !["Ação", "FII"].includes(tipo)) return null;
	const [, emissor, classe] = m;
	const prefixo = tipo === "FII" ? `BR${emissor}CTF` : CLASSE_ISIN[Number(classe)] ? `BR${emissor}${CLASSE_ISIN[Number(classe)]}` : null;
	if (!prefixo) return null;
	const chave = `inv-b3-${nome}`;
	let guardado = CACHE_PROVENTOS.get(chave);
	if (!guardado) {
		try {
			guardado = JSON.parse(localStorage.getItem(chave) ?? "null");
		} catch {
			guardado = null;
		}
	}
	if (guardado?.lista && Date.now() - guardado.em < VALIDADE_PROVENTOS) return guardado.lista;
	if (guardado?.erro && Date.now() - guardado.em < ESPERA_ERRO_BCB) return guardado.lista ?? null;
	const parametros = btoa(
		JSON.stringify(tipo === "FII" ? { cnpj: "0", identifierFund: emissor, typeFund: 7 } : { issuingCompany: emissor, language: "pt-br" }),
	);
	const url =
		tipo === "FII"
			? `https://sistemaswebb3-listados.b3.com.br/fundsProxy/fundsCall/GetListedSupplementFunds/${parametros}`
			: `https://sistemaswebb3-listados.b3.com.br/listedCompaniesProxy/CompanyCall/GetListedSupplementCompany/${parametros}`;
	try {
		let json = await baixarJSON(url);
		if (typeof json === "string") json = JSON.parse(json);
		const dados = Array.isArray(json) ? json[0] : json;
		const lista = (dados?.cashDividends ?? [])
			.filter((c) => String(c.isinCode || c.assetIssued || "").startsWith(prefixo))
			.map((c) => ({
				dataCom: lerData(c.lastDatePrior),
				pagamento: !c.paymentDate || c.paymentDate.startsWith("31/12/9999") ? null : lerData(c.paymentDate),
				valor: numero(c.rate),
				tipo: TIPO_PROVENTO[semAcento(c.label)] ?? c.label ?? "",
			}))
			.filter((c) => c.dataCom && c.valor > 0)
			.sort((a, b) => a.dataCom.localeCompare(b.dataCom) || (a.pagamento ?? "9").localeCompare(b.pagamento ?? "9"));
		const novo = { em: Date.now(), lista };
		CACHE_PROVENTOS.set(chave, novo);
		try {
			localStorage.setItem(chave, JSON.stringify(novo));
		} catch {
			// Sem espaço ou sem acesso: fica só na memória.
		}
		return lista;
	} catch (erro) {
		console.warn("investimentos: proventos da B3 indisponíveis", nome, erro);
		CACHE_PROVENTOS.set(chave, { em: Date.now(), erro: true, lista: guardado?.lista ?? null });
		return guardado?.lista ?? null;
	}
}

// Junta B3 (período que ela cobre) e Yahoo (antes disso). Pela B3 recebe quem tinha
// a cota no fim da data com; pelo Yahoo, quem tinha na véspera da data ex.
// Situação: "recebido" (já pago), "a receber" (data com passou, pagamento depois de
// hoje ou sem data) ou "previsto" (data com ainda não chegou; vale se você mantiver).
function proventosDoAtivo(ativo, yahoo, b3) {
	const dia = hoje();
	const qtdAte = (data, incluindo) => {
		let qtd = 0;
		for (const op of ativo.ops) {
			if (incluindo ? op.data > data : op.data >= data) break;
			qtd += op.tipo === "compra" ? op.qtd : -op.qtd;
		}
		return qtd;
	};
	const base = { nome: ativo.nome, sym: ativo.sym, tipo: ativo.tipo, classe: ativo.classe };
	const out = [];
	const inicioB3 = b3?.length ? b3[0].dataCom : null;
	for (const d of b3 ?? []) {
		const qtd = qtdAte(d.dataCom, true);
		if (qtd <= 1e-9) continue;
		const situacao = d.dataCom > dia ? "previsto" : d.pagamento && d.pagamento <= dia ? "recebido" : "a receber";
		out.push({
			...base,
			data: d.pagamento ?? d.dataCom,
			dataCom: d.dataCom,
			pagamento: d.pagamento,
			porCota: d.valor,
			qtd,
			total: qtd * d.valor,
			tipoProvento: d.tipo,
			situacao,
		});
	}
	for (const d of yahoo ?? []) {
		if ((inicioB3 && d.data > inicioB3) || (d.moeda && d.moeda !== "BRL")) continue;
		const qtd = qtdAte(d.data, false);
		if (qtd <= 1e-9) continue;
		out.push({ ...base, data: d.data, dataEx: d.data, pagamento: null, porCota: d.valor, qtd, total: qtd * d.valor, tipoProvento: "", situacao: "recebido" });
	}
	return out.sort((a, b) => a.data.localeCompare(b.data));
}

const mesesEntre = (de, ate) => {
	const out = [];
	for (let m = de; m <= ate; m = proximoMes(m)) out.push(m);
	return out;
};
const recebido = (p) => p.situacao === "recebido";
const somaProventos = (lista, desde = "") => lista.filter((p) => recebido(p) && p.data >= desde).reduce((s, p) => s + p.total, 0);
const somaAReceber = (lista) => lista.filter((p) => !recebido(p)).reduce((s, p) => s + p.total, 0);
const proximoPagamento = (lista) =>
	lista.filter((p) => !recebido(p) && p.pagamento).sort((a, b) => a.pagamento.localeCompare(b.pagamento))[0] ?? null;
const umAnoAtras = () => somarDias(hoje(), -365);

// Menor faixa do Yahoo que cobre desde a primeira operação.
function faixaHistorico(inicio) {
	const dias = (Date.now() - Date.parse(inicio)) / 864e5;
	if (dias <= 28) return "1mo";
	if (dias <= 88) return "3mo";
	if (dias <= 178) return "6mo";
	if (dias <= 360) return "1y";
	if (dias <= 725) return "2y";
	if (dias <= 1820) return "5y";
	return "max";
}

// Valor e custo da renda variável em cada dia da lista, com a quantidade de cada dia.
function serieRV(ops, historicos, dias) {
	const fechamentos = new Map();
	for (const h of historicos) if (h) fechamentos.set(h.ticker, h.points.map((p) => [chaveDia(p.time), p.close]));
	const estado = new Map();
	const ultimoFechamento = new Map();
	const ultimoPrecoOp = new Map();
	const cursor = new Map();
	let k = 0;
	return dias.map((dia) => {
		while (k < ops.length && ops[k].data <= dia) {
			aplicar(estado, ops[k]);
			ultimoPrecoOp.set(ops[k].sym, ops[k].preco);
			k++;
		}
		for (const [sym, pontos] of fechamentos) {
			let c = cursor.get(sym) ?? 0;
			while (c < pontos.length && pontos[c][0] <= dia) ultimoFechamento.set(sym, pontos[c++][1]);
			cursor.set(sym, c);
		}
		let valor = 0;
		let investido = 0;
		for (const [sym, p] of estado) {
			if (p.qtd <= 0) continue;
			investido += p.custo;
			valor += p.qtd * (ultimoFechamento.get(sym) ?? ultimoPrecoOp.get(sym));
		}
		return { valor, investido };
	});
}

function serieRF(rfs, fatores, dias) {
	return dias.map((dia) => {
		let valor = 0;
		let investido = 0;
		for (const a of rfs) {
			const { lotes } = lotesRF(a, fatores.get(a.sym), dia);
			for (const l of lotes) {
				valor += l.principal * fatores.get(a.sym)(l.data, dia);
				investido += l.principal;
			}
		}
		return { valor, investido };
	});
}

function escalaY(lo, hi, n = 4) {
	if (hi - lo < 1e-6) {
		lo = lo * 0.95;
		hi = hi * 1.05 + 1;
	}
	const bruto = (hi - lo) / n;
	const mag = 10 ** Math.floor(Math.log10(bruto));
	const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= bruto);
	const ticks = [];
	for (let v = Math.floor(lo / passo) * passo; v <= Math.ceil(hi / passo) * passo + passo / 2; v += passo) {
		ticks.push(v);
	}
	return ticks;
}

// ---------- destaques e notícias ----------

// Destaques: quanto cada ativo de renda variável fez a carteira ganhar ou perder no
// período, com notícias recentes sobre os que mais subiram e os que mais caíram.
const PERIODOS_DESTAQUE = [
	{ rotulo: "Hoje", dias: 1 },
	{ rotulo: "7 dias", dias: 7 },
	{ rotulo: "30 dias", dias: 30 },
];
let periodoDestaque = "7 dias";
try {
	periodoDestaque = localStorage.getItem("inv-destaques") || "7 dias";
} catch {
	periodoDestaque = "7 dias";
}
const QTD_DESTAQUES = 3;
const NOTICIAS_POR_ATIVO = 3;
// Os destaques comparam com o fechamento de até 30 dias atrás: precisam de barras diárias.
const FAIXAS_DIARIAS = new Set(["1mo", "3mo", "6mo", "1y", "ytd"]);

async function historicosDiariosRV(ativos, simbolosCambio) {
	const [historicos, cambios] = await Promise.all([
		Promise.all(ativos.map((a) => fonte.getHistory(a.sym, "3mo").catch(() => null))),
		Promise.all(simbolosCambio.map((s) => fonte.getHistory(s, "3mo").catch(() => null))),
	]);
	const porSimbolo = new Map(simbolosCambio.map((s, i) => [s, cambios[i]]));
	return historicos.map((h) => historicoEmReais(h, porSimbolo));
}

// Fechamento do último pregão até `dia` (ou o primeiro da lista, se ela começa depois).
function fechamentoAte(pontos, dia) {
	let v = null;
	for (const [d, c] of pontos) {
		if (d > dia) break;
		v = c;
	}
	return v ?? pontos[0]?.[1] ?? null;
}

// Dia do período em que o preço mais andou no sentido do resultado (maior alta para
// quem ganhou, maior queda para quem perdeu). É desse dia que vêm as notícias.
function maiorMovimento(pontos, inicio, sinal) {
	const dias = [];
	for (let i = 1; i < pontos.length; i++) {
		const [d, c] = pontos[i];
		const anterior = pontos[i - 1][1];
		if (d > inicio && anterior) dias.push({ dia: d, pct: c / anterior - 1 });
	}
	const melhor = (nota) => dias.reduce((a, b) => (!a || nota(b) > nota(a) ? b : a), null);
	const noSentido = melhor((x) => x.pct * sinal);
	const escolhido = noSentido && noSentido.pct * sinal > 0 ? noSentido : melhor((x) => Math.abs(x.pct));
	return escolhido && Math.abs(escolhido.pct) >= 1e-4 ? escolhido : null;
}

// Ganho no período: valor de hoje menos o valor no começo, descontando o que entrou
// (compras) e saiu (vendas) no meio do caminho. "Hoje" é a variação do dia do ativo.
function movimentosDoPeriodo(ativos, posPorSym, fechamentos, periodo, dia) {
	const inicio = somarDias(dia, -periodo.dias);
	const lista = [];
	for (const a of ativos) {
		const p = posPorSym.get(a.sym);
		if (periodo.dias === 1) {
			if (p?.preco != null) lista.push({ ativo: a, ganho: p.dia, pct: p.diaPct, semNegocio: p.semNegocio });
			continue;
		}
		const pontos = fechamentos.get(a.sym);
		if ((p && p.preco == null) || !pontos?.length) continue;
		let qtdInicio = 0;
		let fluxo = 0;
		for (const op of a.ops) {
			if (op.data <= inicio) qtdInicio = op.tipo === "compra" ? qtdInicio + op.qtd : Math.max(0, qtdInicio - op.qtd);
			else fluxo += op.tipo === "compra" ? op.qtd * op.preco + op.taxas : -(op.qtd * op.preco - op.taxas);
		}
		if (qtdInicio < 1e-9 && !a.ops.some((op) => op.data > inicio)) continue;
		const precoInicio = fechamentoAte(pontos, inicio);
		const precoAgora = p?.preco ?? pontos[pontos.length - 1][1];
		const ganho = (p?.valor ?? 0) - qtdInicio * precoInicio - fluxo;
		// A cotação de agora entra como o fechamento de hoje, se hoje teve negócio.
		const serie = [...pontos];
		if (p?.preco != null && !p.semNegocio) {
			if (serie[serie.length - 1][0] === dia) serie[serie.length - 1] = [dia, p.preco];
			else if (serie[serie.length - 1][0] < dia) serie.push([dia, p.preco]);
		}
		lista.push({
			ativo: a,
			ganho,
			pct: precoInicio ? precoAgora / precoInicio - 1 : NaN,
			maior: maiorMovimento(serie, inicio, Math.sign(ganho) || 1),
		});
	}
	return lista;
}

// Ibovespa e dólar no mesmo período, para comparar.
async function contextoDoMercado(periodo, dia) {
	const indices = [
		["Ibovespa", "^BVSP"],
		["dólar", "USDBRL=X"],
	];
	const syms = indices.map(([, s]) => s);
	const hojeSo = periodo.dias === 1;
	const [cotacoes, historicos, ultimo] = await Promise.all([
		fonte.getQuotes(syms),
		hojeSo ? [] : Promise.all(syms.map((s) => fonte.getHistory(s, "3mo").catch(() => null))),
		hojeSo ? ultimosNegocios(syms) : new Map(),
	]);
	return indices
		.map(([nome, s], i) => {
			const q = cotacoes.get(s);
			if (!q) return null;
			if (hojeSo) {
				if (!negociouHoje(s, ultimo.get(s))) return { nome, parado: true };
				return q.previousClose ? { nome, pct: q.change / q.previousClose } : null;
			}
			const pontos = historicos[i]?.points?.map((p) => [chaveDia(p.time), p.close]);
			const antes = pontos?.length ? fechamentoAte(pontos, somarDias(dia, -periodo.dias)) : null;
			return antes ? { nome, pct: q.price / antes - 1 } : null;
		})
		.filter(Boolean);
}

// Notícias do Google Notícias (busca em português, RSS), cada busca guardada por uma
// hora. Em 7 e 30 dias a busca é da véspera ao dia seguinte do maior movimento do
// ativo; sem nada nesses dias, do período todo. No celular o site não libera o acesso (CORS).
const CACHE_NOTICIAS = (globalThis.__investimentosNoticias2 ??= new Map());
// Notícias já escolhidas para cada cartão, para o cartão nascer preenchido.
const NOTICIAS_DO_CARTAO = (globalThis.__investimentosCartoes1 ??= new Map());
const VALIDADE_NOTICIAS = 3600e3;
let motivoFalhaNoticias = "";
const NOMES_CRIPTO = {
	BTC: "bitcoin",
	ETH: "ethereum",
	SOL: "solana",
	ADA: "cardano",
	DOGE: "dogecoin",
	LTC: "litecoin",
	DOT: "polkadot",
	AVAX: "avalanche",
	LINK: "chainlink",
};
// Ação, FII, ETF e BDR aparecem nas notícias pelo código; cripto, pelo nome.
const buscaDoAtivo = (a) => (a.tipo === "Cripto" ? (NOMES_CRIPTO[a.nome] ?? a.nome) : `"${a.nome}"`);
const chaveCartao = (m, periodo) => `${m.ativo.sym}|${periodo.dias}|${m.maior?.dia ?? ""}`;

function textoXML(s) {
	return s
		.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
		.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
		.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
		.replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " })[e])
		.trim();
}

// Itens do RSS: título (sem o " - Fonte" do fim), link, fonte e data.
function lerRSS(xml) {
	return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)]
		.map(([, item]) => {
			const tag = (nome) => textoXML(item.match(new RegExp(`<${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</${nome}>`))?.[1] ?? "");
			const fonte = tag("source");
			let titulo = tag("title");
			if (fonte && titulo.endsWith(` - ${fonte}`)) titulo = titulo.slice(0, -(fonte.length + 3));
			return { titulo, link: tag("link"), fonte, quando: Date.parse(tag("pubDate")) };
		})
		.filter((n) => n.titulo && /^https?:\/\//.test(n.link) && Number.isFinite(n.quando));
}

// `recentes` põe as mais novas primeiro (aba "Hoje"); senão fica a ordem do Google,
// por relevância.
async function noticiasDe(consulta, { recentes = false } = {}) {
	const chave = `inv-noticias-${consulta}`;
	let guardado = CACHE_NOTICIAS.get(chave);
	if (!guardado) {
		try {
			guardado = JSON.parse(localStorage.getItem(chave) ?? "null");
		} catch {
			guardado = null;
		}
	}
	if (guardado?.lista && Date.now() - guardado.em < VALIDADE_NOTICIAS) return guardado.lista;
	if (guardado?.falhou && Date.now() - guardado.falhou < ESPERA_ERRO_BCB) return guardado.lista ?? null;
	const url = `https://news.google.com/rss/search?q=${encodeURIComponent(consulta)}&hl=pt-BR&gl=BR&ceid=BR:pt-419`;
	try {
		const vistos = new Set();
		const lista = lerRSS(await baixarTexto(url))
			.sort((a, b) => (recentes ? b.quando - a.quando : 0))
			.filter((n) => {
				const k = semAcento(n.titulo);
				if (vistos.has(k)) return false;
				vistos.add(k);
				return true;
			})
			.slice(0, NOTICIAS_POR_ATIVO);
		const novo = { em: Date.now(), lista };
		CACHE_NOTICIAS.set(chave, novo);
		try {
			localStorage.setItem(chave, JSON.stringify(novo));
		} catch {
			// Sem espaço ou sem acesso: fica só na memória.
		}
		motivoFalhaNoticias = "";
		return lista;
	} catch (erro) {
		console.warn("investimentos: Google Notícias não respondeu", consulta, erro);
		motivoFalhaNoticias =
			comoBaixar() === "fetch" ? "neste aparelho o Google Notícias não deixa buscar; no computador funciona" : erro?.message || "sem resposta";
		CACHE_NOTICIAS.set(chave, { ...guardado, falhou: Date.now() });
		return guardado?.lista ?? null;
	}
}

const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const diaComSemana = (k) => `${DIAS_SEMANA[new Date(utc(k)).getUTCDay()]}, ${diaMes(k)}`;

// Quando a notícia saiu: "há 3 h" no mesmo dia, depois a data.
function quandoSaiu(ms) {
	const min = Math.max(1, Math.round((Date.now() - ms) / 60e3));
	if (min < 60) return `há ${min} min`;
	if (min < 24 * 60) return `há ${Math.floor(min / 60)} h`;
	return diaComSemana(chaveDia(ms));
}

// Notícias de um cartão: as de hoje (aba "Hoje"), as da véspera ao dia seguinte do
// maior movimento ou, sem nada nesses dias, as do período todo.
async function noticiasDoDestaque(m, periodo) {
	const busca = buscaDoAtivo(m.ativo);
	if (periodo.dias === 1) return { lista: await noticiasDe(`${busca} when:1d`, { recentes: true }), doDia: true };
	if (m.maior) {
		const d = m.maior.dia;
		const doDia = await noticiasDe(`${busca} after:${somarDias(d, -1)} before:${somarDias(d, 1)}`);
		if (doDia?.length) return { lista: doDia, doDia: true };
	}
	return { lista: await noticiasDe(`${busca} when:${periodo.dias}d`), doDia: false };
}

function htmlNoticias(r, m) {
	const nome = esc(m.ativo.nome);
	if (!r.lista) return `<div class="inv-muted">Não consegui buscar notícias (${esc(motivoFalhaNoticias || "sem resposta")}).</div>`;
	if (!r.lista.length) return `<div class="inv-muted">Nenhuma notícia sobre ${nome} no período.</div>`;
	const aviso = !r.doDia && m.maior ? `<div class="inv-muted">Nada sobre ${nome} perto desse dia; notícias do período:</div>` : "";
	return (
		aviso +
		r.lista
			.map(
				(n) =>
					`<div><a class="external-link inv-noticia" href="${esc(n.link)}" target="_blank" rel="noopener">${esc(n.titulo)}</a><small>${esc(
						[n.fonte, quandoSaiu(n.quando)].filter(Boolean).join(" · "),
					)}</small></div>`,
			)
			.join("")
	);
}

function cartaoDestaque(m, periodo) {
	const a = m.ativo;
	const ganho = centavos(m.ganho);
	const pct = Number.isFinite(m.pct) && !m.semNegocio ? `<span class="${sentido(m.pct)}">${pctSinal.format(m.pct)}</span>` : "";
	const maior = m.maior
		? `<div class="inv-destaque-dia">Maior ${m.maior.pct < 0 ? "queda" : "alta"}: <span class="${sentido(m.maior.pct)}">${pctSinal.format(m.maior.pct)}</span> em ${diaComSemana(m.maior.dia)}</div>`
		: "";
	// Com as notícias já escolhidas, o cartão nasce preenchido (sem piscar a cada atualização).
	const pronta = NOTICIAS_DO_CARTAO.get(chaveCartao(m, periodo));
	const noticias = pronta && Date.now() - pronta.em < VALIDADE_NOTICIAS ? htmlNoticias(pronta, m) : `<div class="inv-muted">Buscando notícias…</div>`;
	return `<div class="inv-destaque">
		<div class="inv-destaque-cab"><button data-sym="${esc(a.sym)}" title="Ver operações de ${esc(a.nome)}"><i class="inv-quadro" style="background:${corAtivo(a.sym)}"></i>${esc(a.nome)}</button><b class="${sentido(ganho)}">${seta(ganho)}${moedaSinal.format(ganho)}</b>${pct}</div>
		${maior}
		<div class="inv-noticias" data-noticias="${esc(a.sym)}">${noticias}</div>
	</div>`;
}

function secaoDestaques(movimentos, periodo, contexto, titulo) {
	const altas = movimentos
		.filter((m) => m.ganho >= 0.005)
		.sort((a, b) => b.ganho - a.ganho)
		.slice(0, QTD_DESTAQUES);
	const quedas = movimentos
		.filter((m) => m.ganho <= -0.005)
		.sort((a, b) => a.ganho - b.ganho)
		.slice(0, QTD_DESTAQUES);
	const total = movimentos.reduce((s, m) => s + m.ganho, 0);
	const quando = periodo.dias === 1 ? "hoje" : `em ${periodo.rotulo}`;
	const partes = [
		`Renda variável ${quando}: ${deltaTexto(total)}`,
		...contexto.map((c) =>
			c.parado ? `${c.nome} sem negócios hoje` : `${c.nome} <span class="${sentido(c.pct)}">${seta(c.pct)}${pctSinal.format(c.pct)}</span>`,
		),
	];
	const coluna = (rotulo, lista, vazio) =>
		`<div><div class="inv-subtitulo">${rotulo}</div>${lista.length ? lista.map((m) => cartaoDestaque(m, periodo)).join("") : `<div class="inv-vazio">${vazio}</div>`}</div>`;
	return {
		destaques: [...altas, ...quedas],
		html: `<div>
			<div class="inv-titulo">${titulo}
				<div class="inv-botoes">${PERIODOS_DESTAQUE.map(
					(p) => `<button data-periodo-destaque="${p.rotulo}" class="${p.rotulo === periodo.rotulo ? "ativo" : ""}">${p.rotulo}</button>`,
				).join("")}</div>
			</div>
			<div class="inv-destaques-contexto">${partes.join(" · ")}</div>
			<div class="inv-destaques">
				${coluna("Maiores ganhos", altas, `Nenhum ativo subiu ${quando}.`)}
				${coluna("Maiores perdas", quedas, `Nenhum ativo caiu ${quando}.`)}
			</div>
			<div class="inv-nota">Quanto cada ativo fez você ganhar ou perder ${quando}, em reais, pelas cotas que você tinha (compras e vendas no meio do período descontadas); o % é quanto o preço mudou. ${
				periodo.dias === 1
					? "As notícias são de hoje, as mais novas primeiro."
					: "As notícias são da véspera ao dia seguinte do dia em que o preço mais mexeu; sem nada nesses dias, do período todo."
			} Elas vêm do Google Notícias e ajudam a entender o movimento, mas nem sempre explicam.</div>
		</div>`,
	};
}

// As notícias chegam depois do painel desenhado; cada cartão é preenchido quando a
// busca dele termina.
async function preencherNoticias(destaques, periodo) {
	await Promise.all(
		destaques.map(async (m) => {
			const r = await noticiasDoDestaque(m, periodo);
			if (r.lista) NOTICIAS_DO_CARTAO.set(chaveCartao(m, periodo), { ...r, em: Date.now() });
			for (const el of raiz.querySelectorAll("[data-noticias]")) {
				if (el.dataset.noticias === m.ativo.sym) el.innerHTML = htmlNoticias(r, m);
			}
		}),
	);
}

// ---------- estilo ----------

const CSS = `
.inv-root,.inv-modal{--inv-c1:#2a78d6;--inv-c2:#eb6834;--inv-c3:#1baf7a;--inv-c4:#eda100;--inv-c5:#e87ba4;--inv-c6:#008300;--inv-c7:#6250d6;--inv-c8:#e34948;--inv-outros:#898781;--inv-investido:#898781;--inv-up:#006300;--inv-down:#d03b3b;--inv-bar-up:#0ca30c;--inv-bar-down:#d03b3b}
.theme-dark .inv-root,.theme-dark .inv-modal{--inv-c1:#3987e5;--inv-c2:#d95926;--inv-c3:#199e70;--inv-c4:#c98500;--inv-c5:#d55181;--inv-c6:#008300;--inv-c7:#9085e9;--inv-c8:#e66767;--inv-up:#0ca30c;--inv-down:#e66767}
.inv-root{display:flex;flex-direction:column;gap:24px;margin:8px 0 20px}
.inv-root .up,.inv-modal .up{color:var(--inv-up)}.inv-root .down,.inv-modal .down{color:var(--inv-down)}
.inv-resumo{display:flex;flex-direction:column;gap:10px}
.inv-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px}
.inv-tile{padding:12px 14px;border-radius:8px;background:var(--background-secondary)}
.inv-rotulo{font-size:var(--font-ui-small,13px);color:var(--text-muted)}
.inv-valor{font-size:1.3em;font-weight:600;margin-top:2px;color:var(--text-normal);white-space:nowrap}
.inv-valor .seta{font-size:.7em;vertical-align:.15em}
.inv-tile.hero .inv-valor{font-size:clamp(32px,9vw,48px);line-height:1.1}
.inv-delta{font-size:var(--font-ui-small,13px);margin-top:4px;color:var(--text-muted)}
.inv-status{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:var(--font-ui-small,13px);color:var(--text-muted)}
.inv-root button,.inv-modal button{font-size:var(--font-ui-small,13px);padding:4px 12px;height:auto;cursor:pointer}
.inv-avisos{font-size:var(--font-ui-small,13px);border-left:3px solid var(--inv-c4);padding:8px 12px;background:var(--background-secondary);border-radius:4px;display:flex;flex-direction:column;gap:4px}
.inv-avisos.info{border-left-color:var(--inv-c1)}
.inv-avisos .inv-linha-acao{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.inv-titulo{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-weight:600;margin-bottom:10px;color:var(--text-normal)}
.inv-subtitulo{font-size:var(--font-ui-small,13px);font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;margin:14px 0 6px}
.inv-botoes{display:flex;gap:4px;font-weight:400;flex-wrap:wrap}
.inv-botoes button.ativo{background:var(--interactive-accent);color:var(--text-on-accent)}
.inv-legenda{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:var(--font-ui-small,13px);color:var(--text-muted);margin-bottom:6px}
.inv-legenda span{display:inline-flex;align-items:center;gap:6px}
.inv-legenda b{color:var(--text-normal);font-weight:600}
.inv-traco{display:inline-block;width:14px;height:2px;border-radius:1px}
.inv-quadro{display:inline-block;width:10px;height:10px;border-radius:2px;flex:none}
.inv-grafico{position:relative}
.inv-grafico svg{display:block;width:100%;height:auto;overflow:visible;touch-action:pan-y}
.inv-grafico text{fill:var(--text-muted);font-size:11px;font-variant-numeric:tabular-nums}
.inv-dica{position:absolute;top:0;pointer-events:none;background:var(--background-primary);border:1px solid var(--background-modifier-border);border-radius:6px;padding:6px 10px;font-size:12px;line-height:1.5;box-shadow:var(--shadow-s);white-space:nowrap;display:none;z-index:2;color:var(--text-normal)}
.inv-dica .inv-rotulo{font-size:12px}
.inv-dica span{display:inline-flex;align-items:center;gap:6px}
.inv-barras{display:grid;grid-template-columns:minmax(4.5em,max-content) minmax(60px,1fr) auto;align-items:center;gap:8px 10px;font-size:var(--font-ui-small,13px)}
.inv-linha{display:contents}
.inv-linha>span{max-width:12em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.inv-trilho{position:relative;height:16px}
.inv-zero{position:absolute;top:-4px;bottom:-4px;width:1px;background:var(--text-faint)}
.inv-barra{position:absolute;top:0;bottom:0;min-width:2px}
.inv-barra.up{background:var(--inv-bar-up);border-radius:0 4px 4px 0}
.inv-barra.down{background:var(--inv-bar-down);border-radius:4px 0 0 4px}
.inv-num{text-align:right;font-variant-numeric:tabular-nums;line-height:1.25;min-width:7.5em;color:var(--text-normal)}
.inv-num small{display:block;font-size:11px}
.inv-pizza{display:flex;align-items:center;gap:20px 32px;flex-wrap:wrap}
.inv-pizza svg{width:180px;height:180px;flex:none;overflow:visible}
.inv-pizza path,.inv-pizza circle{transition:opacity .15s}
.inv-pizza .apagada{opacity:.3}
.inv-pizza-total{fill:var(--text-normal);font-size:17px;font-weight:600}
.inv-pizza-rotulo{fill:var(--text-muted);font-size:11px}
.inv-pizza-legenda{display:flex;flex-direction:column;gap:6px;font-size:var(--font-ui-small,13px);color:var(--text-muted);min-width:0;flex:1}
.inv-pizza-legenda.colunas{display:block;columns:2 230px;column-gap:28px}
.inv-pizza-bloco{break-inside:avoid;display:flex;flex-direction:column;gap:5px;margin-bottom:12px}
.inv-pizza-item,.inv-pizza-grupo{display:grid;grid-template-columns:10px minmax(0,1fr) auto auto;align-items:center;gap:8px;cursor:default}
.inv-pizza-grupo{color:var(--text-normal);font-weight:600}
.inv-pizza-grupo span{grid-column:1/3}
.inv-pizza-legenda span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.inv-pizza-legenda b{color:var(--text-normal);font-weight:600;font-variant-numeric:tabular-nums;text-align:right}
.inv-pizza-legenda em{font-style:normal;font-variant-numeric:tabular-nums;text-align:right}
.inv-pizza-item.apagada{opacity:.4}
.inv-tabela-wrap{overflow-x:auto}
.inv-tabela{width:100%;font-variant-numeric:tabular-nums;font-size:var(--font-ui-small,13px);border-collapse:collapse}
.inv-tabela th,.inv-tabela td{text-align:right;white-space:nowrap;vertical-align:middle}
.inv-tabela th:nth-child(-n+2),.inv-tabela td:nth-child(-n+2){text-align:left}
.inv-tabela td:first-child{font-weight:600}
.inv-tabela td small{display:block;font-size:11px;color:var(--text-muted);font-weight:400}
.inv-tabela td.up small,.inv-tabela td.down small{color:inherit}
.inv-tabela td small.inv-neutro{color:var(--text-muted)}
.inv-tabela td small.up{color:var(--inv-up)}.inv-tabela td small.down{color:var(--inv-down)}
.inv-tabela .inv-quadro{margin-right:6px}
.inv-tabela td:first-child small{padding-left:16px}
.inv-tabela tr.inv-clicavel{cursor:pointer}
.inv-tabela tr.inv-clicavel:hover td{background:var(--background-modifier-hover)}
.inv-tabela td.inv-muted{color:var(--text-muted);text-align:left;font-weight:400}
.inv-tabela td.inv-acao-linha{width:1%;padding-left:4px}
.inv-tabela td.inv-acao-linha button{padding:2px 10px}
.inv-modo{margin-bottom:10px}
.inv-form-info{font-size:var(--font-ui-small,13px);color:var(--text-muted);margin-top:8px;line-height:1.5}
.inv-form-info b{font-weight:600}
.inv-nota{font-size:var(--font-ui-small,13px);color:var(--text-muted);margin-top:6px}
.inv-abas{display:flex;gap:4px;border-bottom:1px solid var(--background-modifier-border);margin-bottom:-8px}
.inv-root .inv-abas button{background:none;border:none;box-shadow:none;border-bottom:2px solid transparent;border-radius:0;padding:6px 14px;font-size:var(--font-ui-medium,15px);color:var(--text-muted);margin-bottom:-1px}
.inv-root .inv-abas button.ativo{color:var(--text-normal);border-bottom-color:var(--interactive-accent);font-weight:600}
.inv-mercado th:nth-child(2),.inv-mercado td:nth-child(2){text-align:right}
.inv-mercado td:first-child{white-space:normal;min-width:180px;max-width:300px}
.inv-mercado td:first-child small{padding-left:0;white-space:normal}
.inv-mercado td.inv-muted-num{color:var(--text-faint)}
.inv-spark-celula{width:110px}
.inv-spark{display:block;width:110px;height:30px}
.inv-root .inv-spark-botao{background:transparent;border:1px solid transparent;box-shadow:none;padding:2px;height:auto;border-radius:4px;cursor:zoom-in}
.inv-root .inv-spark-botao:hover{border-color:var(--background-modifier-border);background:var(--background-modifier-hover)}
.inv-modal .modal.inv-modal-largo{width:min(920px,96vw)}
.inv-modal .inv-ligados{font-size:12px;color:var(--text-muted)}
.inv-modal .inv-ligados button{padding:0 7px;margin:0 3px 0 2px;font-size:12px}
.inv-ligados{font-size:12px;color:var(--text-muted);font-weight:400;margin-top:4px;line-height:1.9}
.inv-root .inv-ligados button{padding:0 7px;margin:0 3px 0 2px;font-size:12px;line-height:1.6}
.inv-filtros{display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap;font-size:var(--font-ui-small,13px);color:var(--text-muted)}
.inv-filtros button{display:inline-flex;align-items:center;gap:6px}
.inv-filtros .inv-sep{width:1px;align-self:stretch;background:var(--background-modifier-border);margin:2px 2px}
.inv-fatos{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:6px 16px;font-size:var(--font-ui-small,13px);padding:12px 14px;border-radius:8px;border:1px solid var(--background-modifier-border)}
.inv-fatos span:nth-child(odd){color:var(--text-muted)}
.inv-fatos span:nth-child(even){color:var(--text-normal)}
.inv-cat th:nth-child(2),.inv-cat td:nth-child(2){text-align:right}
.inv-cat tfoot td{font-weight:600;border-top:2px solid var(--background-modifier-border)}
.inv-cat tfoot td small{font-weight:400}
.inv-cat td:first-child small{padding-left:0}
.inv-prov th:nth-child(2),.inv-prov td:nth-child(2){text-align:left}
.inv-prov td:first-child small{padding-left:0}
.inv-prov:not(.sem-ativo) th:nth-child(3),.inv-prov:not(.sem-ativo) td:nth-child(3){text-align:left}
.inv-grafico path.apagada{opacity:.35}
@media (max-width:520px){.inv-fatos{grid-template-columns:1fr;gap:2px}.inv-fatos span:nth-child(even){margin-bottom:6px}}
.inv-chips{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:var(--font-ui-small,13px);color:var(--text-muted);margin-top:10px}
.inv-destaques-contexto{font-size:var(--font-ui-small,13px);color:var(--text-muted);margin:-2px 0 12px}
.inv-destaques{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:4px 28px}
.inv-destaques .inv-subtitulo{margin-top:0}
.inv-destaque{padding:10px 0;border-top:1px solid var(--background-modifier-border)}
.inv-destaque-cab{display:flex;align-items:baseline;gap:4px 10px;flex-wrap:wrap;font-variant-numeric:tabular-nums}
.inv-root .inv-destaque-cab button{display:inline-flex;align-items:center;gap:6px;background:none;border:none;box-shadow:none;padding:0;font-weight:600;font-size:var(--font-ui-medium,15px);color:var(--text-normal)}
.inv-root .inv-destaque-cab button:hover{text-decoration:underline}
.inv-destaque-cab b{font-weight:600}
.inv-destaque-cab span{font-size:var(--font-ui-small,13px)}
.inv-destaque-dia{font-size:var(--font-ui-small,13px);color:var(--text-muted);margin-top:2px}
.inv-noticias{display:flex;flex-direction:column;gap:8px;margin-top:8px;font-size:var(--font-ui-small,13px);line-height:1.35}
.inv-noticias small{display:block;font-size:11px;color:var(--text-muted);margin-top:1px}
.inv-noticias .inv-muted{color:var(--text-muted)}
.inv-vazio{color:var(--text-muted);font-size:var(--font-ui-small,13px);padding:12px 0}
.inv-modal .modal{width:min(680px,96vw);max-height:90vh;display:flex;flex-direction:column}
.inv-modal .modal-content{display:flex;flex-direction:column;gap:18px;overflow-y:auto;padding-bottom:4px}
.inv-modal .modal-close-button{display:flex;align-items:center;justify-content:center;font-size:16px;cursor:pointer;color:var(--text-muted)}
.inv-cab{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;font-size:var(--font-ui-small,13px);color:var(--text-muted)}
.inv-cab label{display:inline-flex;align-items:center;gap:6px}
.inv-mini{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}
.inv-mini .inv-tile{padding:8px 12px}
.inv-mini .inv-valor{font-size:1.1em}
.inv-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}
.inv-form label{display:flex;flex-direction:column;gap:4px;min-width:0;font-size:var(--font-ui-small,13px);color:var(--text-muted)}
.inv-form input,.inv-form select{width:100%;min-width:0;box-sizing:border-box}
.inv-form-rodape{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:var(--font-ui-small,13px);margin-top:8px;min-height:1.4em}
.inv-total{color:var(--text-muted)}
.inv-erro{color:var(--inv-down)}
.inv-acoes{display:flex;justify-content:flex-end;gap:8px}
.inv-dica-ativo{font-size:var(--font-ui-small,13px);color:var(--text-muted);min-height:1.4em}
button.inv-confirmar{background:var(--inv-bar-down);color:#fff}
`;

function aplicarEstilo() {
	let el = document.getElementById("inv-estilo");
	if (!el) {
		el = document.createElement("style");
		el.id = "inv-estilo";
		document.head.appendChild(el);
	}
	if (el.textContent !== CSS) el.textContent = CSS;
}

// ---------- pedaços do painel ----------

const corDe = (slot) => (slot ? `var(--inv-c${slot})` : "var(--inv-outros)");

function tile(rotulo, valor, delta, classe = "") {
	return `<div class="inv-tile ${classe}"><div class="inv-rotulo">${rotulo}</div><div class="inv-valor">${valor}</div>${
		delta ? `<div class="inv-delta">${delta}</div>` : ""
	}</div>`;
}

function valorColorido(valor) {
	return `<span class="${sentido(valor)}">${valor ? `<span class="seta">${seta(valor)}</span>` : ""}${moedaSinal.format(valor)}</span>`;
}

function deltaTexto(valor, fracao, sufixo = "") {
	const v = centavos(valor);
	return `<span class="${sentido(v)}">${seta(v)}${moedaSinal.format(v)}${
		v && Number.isFinite(fracao) ? ` (${pctSinal.format(fracao)})` : ""
	}</span>${sufixo}`;
}

// Linha "hoje" das tabelas, em reais e em %: "▲ +R$ 12,34 (+0,50%) hoje".
function diaTexto(valor, fracao, dica = "") {
	const v = centavos(valor);
	return `<small class="${sentido(v)}"${dica ? ` title="${esc(dica)}"` : ""}>${seta(v)}${moedaSinal.format(v)}${
		v && Number.isFinite(fracao) ? ` (${pctSinal.format(fracao)})` : ""
	} hoje</small>`;
}

// "Hoje" de um ativo de renda variável, ou "sem negócios hoje" quando o último negócio
// foi num dia anterior (fim de semana, feriado, antes da abertura).
function diaDoAtivo(p) {
	if (!p.semNegocio) return diaTexto(p.dia, p.diaPct);
	const quando = p.semNegocio.dia ? ` (${dataLonga(p.semNegocio.dia)})` : "";
	return `<small title="${esc(`Variação de hoje fica zerada. No último pregão${quando}: ${pctSinal.format(p.semNegocio.pct)}.`)}">sem negócios hoje</small>`;
}

// Ativo cotado em outra moeda: o preço na moeda de origem e o câmbio, cada um com a
// própria variação de hoje, para ver qual dos dois mexeu no valor em reais.
function moedaDoDia(e) {
	const variacao = (f) => (Math.abs(f) < 5e-5 ? "" : ` · ${seta(f)}${pctSinal.format(f)}`);
	return `<small class="${sentido(centavos(e.diaAtivo))}">${precoEm(e.preco, e.moeda)}${variacao(e.diaPctOrigem)}</small><small class="${
		e.cambioSemNegocio ? "" : sentido(centavos(e.diaCambio))
	}">${nomeMoeda(e.moeda)} ${precoUnit(e.cambio)}${e.cambioSemNegocio ? " · sem negócios hoje" : variacao(e.diaPctCambio)}</small>`;
}

function graficoEvolucao(serie, largura) {
	if (serie.length < 2) {
		return { html: `<div class="inv-vazio">Ainda não há dias suficientes para desenhar a evolução.</div>` };
	}
	const W = Math.max(320, Math.round(largura));
	const H = 240;
	const x0 = 62;
	const x1 = W - 10;
	const y0 = 10;
	const y1 = H - 26;
	const ticks = escalaY(
		Math.min(...serie.map((p) => Math.min(p.valor, p.investido))),
		Math.max(...serie.map((p) => Math.max(p.valor, p.investido))),
	);
	const lo = ticks[0];
	const hi = ticks[ticks.length - 1];
	const n = serie.length;
	const X = (i) => x0 + (i * (x1 - x0)) / (n - 1);
	const Y = (v) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);

	const grade = ticks
		.map(
			(t) =>
				`<line x1="${x0}" x2="${x1}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--background-modifier-border)" stroke-width="1"/>` +
				`<text x="${x0 - 8}" y="${Y(t) + 4}" text-anchor="end">${eixo(t)}</text>`,
		)
		.join("");

	const curto = (Date.parse(serie[n - 1].dia) - Date.parse(serie[0].dia)) / 864e5 <= 92;
	const qtdRotulos = Math.min(5, Math.max(2, Math.floor((x1 - x0) / 110)));
	const indices = [...new Set(Array.from({ length: qtdRotulos }, (_, j) => Math.round((j * (n - 1)) / (qtdRotulos - 1))))];
	const eixoX = indices
		.map((i, j) => {
			const ancora = j === 0 ? "start" : j === indices.length - 1 ? "end" : "middle";
			return `<text x="${X(i)}" y="${H - 6}" text-anchor="${ancora}">${curto ? diaMes(serie[i].dia) : mesAno(serie[i].dia)}</text>`;
		})
		.join("");

	const linhaValor = serie.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p.valor).toFixed(1)}`).join("");
	const area = `${linhaValor}L${X(n - 1).toFixed(1)},${y1}L${x0},${y1}Z`;
	const linhaInvestido = serie
		.map((p, i) => (i ? `H${X(i).toFixed(1)}V${Y(p.investido).toFixed(1)}` : `M${x0},${Y(p.investido).toFixed(1)}`))
		.join("");

	const ultimo = serie[n - 1];
	const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolução do valor da carteira e do valor investido">
		${grade}
		<line x1="${x0}" x2="${x1}" y1="${y1}" y2="${y1}" stroke="var(--text-faint)" stroke-width="1"/>
		${eixoX}
		<path d="${area}" fill="var(--inv-c1)" fill-opacity="0.1"/>
		<path d="${linhaInvestido}" fill="none" stroke="var(--inv-investido)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
		<path d="${linhaValor}" fill="none" stroke="var(--inv-c1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
		<circle cx="${X(n - 1)}" cy="${Y(ultimo.valor)}" r="4" fill="var(--inv-c1)" stroke="var(--background-primary)" stroke-width="2"/>
		<g class="inv-mira" style="display:none">
			<line y1="${y0}" y2="${y1}" stroke="var(--text-faint)" stroke-width="1"/>
			<circle class="inv-mira-inv" r="4" fill="var(--inv-investido)" stroke="var(--background-primary)" stroke-width="2"/>
			<circle class="inv-mira-val" r="4" fill="var(--inv-c1)" stroke="var(--background-primary)" stroke-width="2"/>
		</g>
		<rect class="inv-alvo" x="${x0}" y="0" width="${x1 - x0}" height="${y1}" fill="transparent"/>
	</svg>`;

	const html = `<div class="inv-legenda">
			<span><i class="inv-traco" style="background:var(--inv-c1)"></i>Valor da carteira</span>
			<span><i class="inv-traco" style="background:var(--inv-investido)"></i>Valor investido</span>
		</div>
		<div class="inv-grafico">${svg}<div class="inv-dica"></div></div>`;

	// Mira + dica ao passar o mouse (ou o dedo) pelo gráfico.
	const ligar = (el) => {
		const svgEl = el.querySelector("svg");
		const alvo = el.querySelector(".inv-alvo");
		const mira = el.querySelector(".inv-mira");
		const dica = el.querySelector(".inv-dica");
		if (!svgEl || !alvo) return;
		const mover = (e) => {
			const caixa = svgEl.getBoundingClientRect();
			const escala = W / caixa.width;
			const xs = (e.clientX - caixa.left) * escala;
			const i = Math.max(0, Math.min(n - 1, Math.round(((xs - x0) / (x1 - x0)) * (n - 1))));
			const p = serie[i];
			mira.style.display = "";
			mira.querySelector("line").setAttribute("x1", X(i));
			mira.querySelector("line").setAttribute("x2", X(i));
			mira.querySelector(".inv-mira-val").setAttribute("cx", X(i));
			mira.querySelector(".inv-mira-val").setAttribute("cy", Y(p.valor));
			mira.querySelector(".inv-mira-inv").setAttribute("cx", X(i));
			mira.querySelector(".inv-mira-inv").setAttribute("cy", Y(p.investido));
			const r = p.valor - p.investido;
			dica.innerHTML = `<div class="inv-rotulo">${dataLonga(p.dia)}</div>
				<span><i class="inv-traco" style="background:var(--inv-c1)"></i>Carteira <b>${moeda.format(p.valor)}</b></span><br>
				<span><i class="inv-traco" style="background:var(--inv-investido)"></i>Investido <b>${moeda.format(p.investido)}</b></span><br>
				Resultado ${deltaTexto(r, p.investido ? r / p.investido : NaN)}`;
			dica.style.display = "block";
			const px = X(i) / escala;
			const larguraDica = dica.offsetWidth;
			dica.style.left = `${px + 12 + larguraDica > caixa.width ? px - 12 - larguraDica : px + 12}px`;
		};
		alvo.addEventListener("pointermove", mover);
		alvo.addEventListener("pointerdown", mover);
		alvo.addEventListener("pointerleave", () => {
			mira.style.display = "none";
			dica.style.display = "none";
		});
	};
	return { html, ligar };
}

function barrasResultado(itens) {
	const lista = [...itens].sort((a, b) => b.resultado - a.resultado);
	if (!lista.length) return `<div class="inv-vazio">Sem valores para calcular o resultado.</div>`;
	const maxPos = Math.max(0, ...lista.map((p) => p.resultado));
	const maxNeg = Math.max(0, ...lista.map((p) => -p.resultado));
	const total = maxPos + maxNeg || 1;
	const zero = (100 * maxNeg) / total;
	return `<div class="inv-barras">${lista
		.map((p) => {
			const w = (100 * Math.abs(p.resultado)) / total;
			const barra =
				p.resultado >= 0
					? `<div class="inv-barra up" style="left:${zero}%;width:${w}%"></div>`
					: `<div class="inv-barra down" style="right:${100 - zero}%;width:${w}%"></div>`;
			const dica = `${p.nome}: ${moedaSinal.format(p.resultado)} (${pctSinal.format(p.resultadoPct)}) sobre ${moeda.format(p.custo)} investidos`;
			return `<div class="inv-linha">
				<span title="${esc(dica)}">${esc(p.nome)}</span>
				<div class="inv-trilho" title="${esc(dica)}">${barra}<div class="inv-zero" style="left:${zero}%"></div></div>
				<div class="inv-num" title="${esc(dica)}">${seta(p.resultado)}${moedaSinal.format(p.resultado)}<small class="${sentido(p.resultado)}">${pctSinal.format(p.resultadoPct)}</small></div>
			</div>`;
		})
		.join("")}</div>`;
}

// Tom da cor da categoria para o i-ésimo ativo dela (do maior para o menor): começa
// um pouco mais escuro que a cor da categoria e vai clareando em direção ao fundo
// (no tema escuro, escurecendo), para todos os ativos caberem na pizza sem "Outros".
function tomDaCategoria(base, i, n) {
	if (n <= 1) return base;
	const passo = -20 + (70 * i) / (n - 1);
	if (Math.abs(passo) < 1) return base;
	return passo < 0
		? `color-mix(in oklab, ${base}, var(--text-normal) ${Math.round(-passo)}%)`
		: `color-mix(in oklab, ${base}, var(--background-primary) ${Math.round(passo)}%)`;
}
const corAtivo = (sym) => CORES_ATIVO.get(sym) ?? corDe(null);

// Fatias da distribuição: por ativo (todos, agrupados por categoria), por tipo ou por
// classe. Por tipo e por classe, mais de 8 grupos vira "Outros".
function fatiasDistribuicao(itens) {
	const soma = (lista) => lista.reduce((s, p) => s + p.valor, 0);
	let fatias;
	let outros = 0;
	if (distribuirPor === "ativo") {
		const ordem = [...NOMES_TIPOS, ...NOMES_TIPOS_RF];
		fatias = itens
			.filter((p) => p.valor > 0)
			.sort((a, b) => ordem.indexOf(a.tipo) - ordem.indexOf(b.tipo) || b.valor - a.valor)
			.map((p) => ({ nome: p.nome, valor: p.valor, cor: corAtivo(p.sym), grupo: p.tipo }));
	} else {
		const porClasse = distribuirPor === "classe";
		const grupos = (porClasse ? CLASSES : [...NOMES_TIPOS, ...NOMES_TIPOS_RF])
			.map((nome) => ({ nome, valor: soma(itens.filter((p) => (porClasse ? p.classeNome : p.tipo) === nome)) }))
			.filter((f) => f.valor > 0);
		fatias = grupos
			.slice(0, 8)
			.map((f, i) => ({ ...f, cor: porClasse ? corDe(CLASSES.indexOf(f.nome) + 1) : (CORES_TIPO.get(f.nome) ?? corDe(i + 1)) }));
		outros = soma(grupos.slice(8));
	}
	if (outros > 0) fatias.push({ nome: "Outros", valor: outros, cor: corDe(null) });
	return fatias;
}

function pizza(itens) {
	const fatias = fatiasDistribuicao(itens);
	const total = fatias.reduce((s, f) => s + f.valor, 0);
	if (!total) return `<div class="inv-vazio">Sem valores para distribuir.</div>`;
	const C = 90;
	const R = 86;
	const r = 56;
	const dica = (f) => esc(`${f.nome}: ${moeda.format(f.valor)} (${pctPeso.format(f.valor / total)})`);
	let ang = -Math.PI / 2;
	const ponto = (a, raio) => `${(C + raio * Math.cos(a)).toFixed(2)},${(C + raio * Math.sin(a)).toFixed(2)}`;
	const arcos = fatias
		.map((f, i) => {
			if (fatias.length === 1) {
				return `<circle data-i="${i}" cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="${f.cor}" stroke-width="${R - r}"><title>${dica(f)}</title></circle>`;
			}
			const a0 = ang;
			const a1 = ang + (f.valor / total) * 2 * Math.PI;
			ang = a1;
			const grande = a1 - a0 > Math.PI ? 1 : 0;
			return `<path data-i="${i}" d="M${ponto(a0, R)} A${R},${R} 0 ${grande} 1 ${ponto(a1, R)} L${ponto(a1, r)} A${r},${r} 0 ${grande} 0 ${ponto(a0, r)} Z" fill="${f.cor}" stroke="var(--background-primary)" stroke-width="2" stroke-linejoin="round"><title>${dica(f)}</title></path>`;
		})
		.join("");
	const item = (f, i) =>
		`<div class="inv-pizza-item" data-i="${i}" title="${dica(f)}"><i class="inv-quadro" style="background:${f.cor}"></i><span>${esc(f.nome)}</span><b>${pctPeso.format(f.valor / total)}</b><em>${moeda.format(f.valor)}</em></div>`;
	// Por ativo, a legenda vem em blocos por categoria, com o total de cada uma.
	const grupos = [];
	fatias.forEach((f, i) => {
		const ultimo = grupos[grupos.length - 1];
		if (f.grupo && ultimo?.nome === f.grupo) ultimo.itens.push([f, i]);
		else grupos.push({ nome: f.grupo, itens: [[f, i]] });
	});
	const comGrupos = fatias.some((f) => f.grupo);
	const legenda = comGrupos
		? grupos
				.map((g) => {
					const valor = g.itens.reduce((s, [f]) => s + f.valor, 0);
					return `<div class="inv-pizza-bloco"><div class="inv-pizza-grupo"><span>${esc(g.nome)}</span><b>${pctPeso.format(valor / total)}</b><em>${moeda.format(valor)}</em></div>${g.itens
						.map(([f, i]) => item(f, i))
						.join("")}</div>`;
				})
				.join("")
		: fatias.map(item).join("");
	return `<div class="inv-pizza">
		<svg viewBox="0 0 ${C * 2} ${C * 2}" role="img" aria-label="Distribuição da carteira">${arcos}
			<text class="inv-pizza-total" x="${C}" y="${C + 2}" text-anchor="middle">${eixo(total)}</text>
			<text class="inv-pizza-rotulo" x="${C}" y="${C + 18}" text-anchor="middle">total</text>
		</svg>
		<div class="inv-pizza-legenda${fatias.length > 10 ? " colunas" : ""}">${legenda}</div>
	</div>`;
}

// Passar o mouse numa fatia ou na legenda destaca o item.
function ligarPizza(el) {
	const partes = el.querySelectorAll(".inv-pizza [data-i]");
	partes.forEach((p) => {
		p.addEventListener("mouseenter", () => partes.forEach((q) => q.classList.toggle("apagada", q.dataset.i !== p.dataset.i)));
		p.addEventListener("mouseleave", () => partes.forEach((q) => q.classList.remove("apagada")));
	});
}

// Colunas com os proventos de cada mês, pelo mês em que o dinheiro cai (ou pela data
// ex, quando a data de pagamento não é conhecida). O que ainda vai ser pago aparece
// por cima, mais claro.
function graficoProventos(lista, meses, largura) {
	const porMes = new Map(meses.map((m) => [m, []]));
	for (const p of lista) if (recebido(p) || p.pagamento) porMes.get(p.data.slice(0, 7))?.push(p);
	const somaDe = (m, pago) => porMes.get(m).filter((p) => recebido(p) === pago).reduce((s, p) => s + p.total, 0);
	const pagos = meses.map((m) => somaDe(m, true));
	const futuros = meses.map((m) => somaDe(m, false));
	const temFuturo = futuros.some((v) => v > 0);
	const W = Math.max(320, Math.round(largura));
	const H = 200;
	const x0 = 62;
	const x1 = W - 10;
	const y0 = 10;
	const y1 = H - 26;
	const ticks = escalaY(0, Math.max(...meses.map((_, i) => pagos[i] + futuros[i]), 0.01));
	const hi = ticks[ticks.length - 1];
	const Y = (v) => y1 - (v / hi) * (y1 - y0);
	const n = meses.length;
	const banda = (x1 - x0) / n;
	const larguraBarra = Math.min(24, banda * 0.6);
	const centro = (i) => x0 + banda * (i + 0.5);
	const grade = ticks
		.map(
			(t) =>
				`<line x1="${x0}" x2="${x1}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--background-modifier-border)" stroke-width="1"/>` +
				`<text x="${x0 - 8}" y="${Y(t) + 4}" text-anchor="end">${t < 10 && t > 0 ? moeda.format(t) : eixo(t)}</text>`,
		)
		.join("");
	const passoRotulo = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((x1 - x0) / 44))));
	const rotulos = meses
		.map((m, i) =>
			i % passoRotulo === 0 || i === n - 1
				? `<text x="${centro(i)}" y="${H - 6}" text-anchor="middle">${MESES[+m.slice(5, 7) - 1]}${m.endsWith("-01") || i === 0 ? `/${m.slice(2, 4)}` : ""}</text>`
				: "",
		)
		.join("");
	// Segmento com cantos arredondados só no topo da coluna; 2px de espaço entre os dois.
	const segmento = (x, base, topo, arredondar, cor, opacidade, i) => {
		if (base - topo < 0.5) return "";
		const r = arredondar ? Math.min(4, (base - topo) / 2, larguraBarra / 2) : 0;
		return `<path data-i="${i}" d="M${x},${base} V${topo + r} Q${x},${topo} ${x + r},${topo} H${x + larguraBarra - r} Q${x + larguraBarra},${topo} ${x + larguraBarra},${topo + r} V${base} Z" fill="${cor}" fill-opacity="${opacidade}"/>`;
	};
	const barras = meses
		.map((_, i) => {
			const x = centro(i) - larguraBarra / 2;
			const topoPago = Y(pagos[i]);
			const temPago = pagos[i] > 0;
			const futuro = futuros[i] > 0;
			return (
				segmento(x, y1, topoPago, !futuro, "var(--inv-c3)", 1, i) +
				(futuro ? segmento(x, temPago ? topoPago - 2 : y1, Y(pagos[i] + futuros[i]) - (temPago ? 2 : 0), true, "var(--inv-c3)", 0.4, i) : "")
			);
		})
		.join("");
	const alvos = meses
		.map((_, i) => `<rect class="inv-alvo-mes" data-i="${i}" x="${x0 + banda * i}" y="${y0}" width="${banda}" height="${y1 - y0}" fill="transparent"/>`)
		.join("");
	const legenda = temFuturo
		? `<div class="inv-legenda"><span><i class="inv-quadro" style="background:var(--inv-c3)"></i>Recebido</span><span><i class="inv-quadro" style="background:var(--inv-c3);opacity:.4"></i>A receber</span></div>`
		: "";
	const html = `${legenda}<div class="inv-grafico">
		<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Proventos por mês">${grade}
			<line x1="${x0}" x2="${x1}" y1="${y1}" y2="${y1}" stroke="var(--text-faint)" stroke-width="1"/>
			${rotulos}${barras}${alvos}
		</svg><div class="inv-dica"></div></div>`;

	// Dica com o total do mês e o que cada ativo paga.
	const ligar = (el) => {
		const svgEl = el.querySelector("svg");
		const dica = el.querySelector(".inv-dica");
		el.querySelectorAll(".inv-alvo-mes").forEach((alvo) => {
			const mostrar = () => {
				const i = Number(alvo.dataset.i);
				const m = meses[i];
				const doMes = [...porMes.get(m)].sort((a, b) => b.total - a.total);
				el.querySelectorAll("path[data-i]").forEach((b) => b.classList.toggle("apagada", b.dataset.i !== alvo.dataset.i));
				const partes = [];
				if (pagos[i] > 0) partes.push(`Recebido <b>${moeda.format(pagos[i])}</b>`);
				if (futuros[i] > 0) partes.push(`A receber <b>${moeda.format(futuros[i])}</b>`);
				dica.innerHTML = `<div class="inv-rotulo">${MESES_LONGOS[+m.slice(5, 7) - 1]} de ${m.slice(0, 4)}</div>${partes.join("<br>") || "Nada"}${doMes
					.slice(0, 8)
					.map((p) => `<br>${esc(p.nome)}: ${moeda.format(p.total)}${recebido(p) ? "" : " (a receber)"}`)
					.join("")}${doMes.length > 8 ? `<br>e mais ${doMes.length - 8}` : ""}`;
				dica.style.display = "block";
				const caixa = svgEl.getBoundingClientRect();
				const px = (centro(i) * caixa.width) / W;
				const larguraDica = dica.offsetWidth;
				dica.style.left = `${px + 14 + larguraDica > caixa.width ? px - 14 - larguraDica : px + 14}px`;
			};
			alvo.addEventListener("pointerenter", mostrar);
			alvo.addEventListener("pointerdown", mostrar);
			alvo.addEventListener("pointerleave", () => {
				dica.style.display = "none";
				el.querySelectorAll("path[data-i]").forEach((b) => b.classList.remove("apagada"));
			});
		});
	};
	return { html, ligar };
}

const SITUACAO_TEXTO = { recebido: "recebido", "a receber": "a receber", previsto: "previsto" };

// Tabela de proventos. `futuros` mostra o que falta receber (mais próximo primeiro);
// senão, os já recebidos (mais recente primeiro). `comAtivo` liga a coluna do ativo.
function tabelaProventos(lista, { limite = Infinity, futuros = false, comAtivo = true, comSituacao = false } = {}) {
	const ordenada = futuros
		? lista.filter((p) => !recebido(p)).sort((a, b) => (a.pagamento ?? "9999").localeCompare(b.pagamento ?? "9999") || a.dataCom.localeCompare(b.dataCom))
		: comSituacao
			? [...lista].sort((a, b) => b.data.localeCompare(a.data))
			: lista.filter(recebido).sort((a, b) => b.data.localeCompare(a.data));
	const linhas = ordenada
		.slice(0, limite)
		.map(
			(p) => `<tr>
				<td style="font-weight:400">${p.pagamento ? dataLonga(p.pagamento) : recebido(p) ? "—" : "a definir"}${
					p.dataCom ? `<small>data com ${dataLonga(p.dataCom)}</small>` : p.dataEx ? `<small>data ex ${dataLonga(p.dataEx)}</small>` : ""
				}</td>
				${comAtivo ? `<td>${esc(p.nome)}</td>` : ""}
				<td>${esc(p.tipoProvento || "—")}${comSituacao ? `<small>${SITUACAO_TEXTO[p.situacao]}</small>` : ""}</td>
				<td>${precoUnit(p.porCota)}</td>
				<td>${qtdFmt.format(p.qtd)}</td>
				<td>${moeda.format(p.total)}</td>
			</tr>`,
		)
		.join("");
	return `<div class="inv-tabela-wrap"><table class="inv-tabela inv-prov${comAtivo ? "" : " sem-ativo"}">
		<thead><tr><th>Pagamento</th>${comAtivo ? "<th>Ativo</th>" : ""}<th>Tipo</th><th>Por cota</th><th>Cotas</th><th>Total</th></tr></thead>
		<tbody>${linhas}</tbody></table></div>`;
}

function celulaIR(p) {
	let detalhe = "";
	if (p.valor != null) {
		if (p.isento) detalhe = "isento";
		else if (p.resultado <= 0) detalhe = "sem lucro";
		else detalhe = `≈ ${moeda.format(p.irEstimado)}`;
	}
	return `<td title="${esc(`IR de ${taxaFmt.format(p.ir)}% sobre o lucro na venda (${regraTexto(p.tipo)}).`)}">${taxaFmt.format(p.ir)}%${
		detalhe ? `<small>${detalhe}</small>` : ""
	}</td>`;
}

function tabelaRV(posicoes, semOperacoes, valorTotal) {
	const linhas = posicoes.map((p) => {
		const peso = `<small>${pctPeso.format((p.valor ?? p.custo) / valorTotal)} da carteira</small>`;
		return `<tr class="inv-clicavel" data-sym="${esc(p.sym)}" title="Ver e lançar operações de ${esc(p.nome)}">
			<td><i class="inv-quadro" style="background:${corAtivo(p.sym)}"></i>${esc(p.nome)}</td>
			<td>${esc(p.tipo)}</td>
			<td>${qtdFmt.format(p.qtd)}</td>
			<td>${precoUnit(p.medio)}</td>
			${
				p.preco == null
					? `<td class="inv-muted">sem cotação</td><td>${moeda.format(p.custo)}${peso}</td><td>—</td>`
					: `<td>${precoUnit(p.preco)}${diaDoAtivo(p)}${p.ext ? moedaDoDia(p.ext) : ""}</td>
			<td>${moeda.format(p.valor)}${peso}</td>
			<td class="${sentido(p.resultado)}">${seta(p.resultado)}${moedaSinal.format(p.resultado)}<small>${pctSinal.format(p.resultadoPct)}</small>${
				(p.proventos > 0.005 ? `<small class="inv-neutro">+${moeda.format(p.proventos)} em proventos</small>` : "") +
				(p.aReceber > 0.005 ? `<small class="inv-neutro">+${moeda.format(p.aReceber)} a receber</small>` : "")
			}</td>`
			}
			${celulaIR(p)}
			<td class="inv-acao-linha"><button data-vender="${esc(p.sym)}" title="Registrar venda de ${esc(p.nome)}">Vender</button></td>
		</tr>`;
	});
	for (const a of semOperacoes) {
		linhas.push(`<tr class="inv-clicavel" data-sym="${esc(a.sym)}" title="Lançar operações de ${esc(a.nome)}">
			<td><i class="inv-quadro" style="background:${corAtivo(a.sym)}"></i>${esc(a.nome)}</td>
			<td>${esc(a.tipo)}</td>
			<td colspan="7" class="inv-muted">sem operações; clique para lançar</td>
		</tr>`);
	}
	const emOutraMoeda = posicoes.filter((p) => p.ext);
	const nota = emOutraMoeda.length
		? `<div class="inv-nota">${esc(listaNomes(emOutraMoeda.map((p) => p.nome)))} ${emOutraMoeda.length > 1 ? "são cotados" : "é cotado"} em ${listaNomes([
				...new Set(emOutraMoeda.map((p) => nomeMoeda(p.ext.moeda))),
			])} e ${emOutraMoeda.length > 1 ? "convertidos" : "convertido"} para reais. Embaixo da cotação: o preço na moeda de origem e o câmbio, cada um com a variação de hoje.</div>`
		: "";
	return `<div class="inv-tabela-wrap"><table class="inv-tabela">
		<thead><tr><th>Ativo</th><th>Tipo</th><th>Qtd</th><th>Preço médio</th><th>Cotação</th><th>Valor</th><th>Resultado</th><th>IR na venda</th><th></th></tr></thead>
		<tbody>${linhas.join("")}</tbody></table></div>${nota}`;
}

// "Se vender hoje": preço de mercado do Tesouro; nos outros o resgate sai pela curva.
function celulaMercado(a) {
	const m = a.mercado;
	if (m) {
		const dica = `Preço de venda do Tesouro Direto: taxa de ${taxaFmt.format(m.taxa)}% em ${dataLonga(m.data)}, contra ${taxaFmt.format(a.taxa)}% contratados. É o que entra se vender hoje; segurando até o vencimento, vale a curva.`;
		const liquido = m.imposto >= 0.005 ? ` · líquido ${moeda.format(m.liquido)}` : "";
		return `<td title="${esc(dica)}">≈ ${moeda.format(m.valor)}<small class="${sentido(m.rendimento)}">${seta(m.rendimento)}${moedaSinal.format(m.rendimento)}${liquido}</small></td>`;
	}
	if (TIPOS_MERCADO.has(a.tipo)) {
		return `<td class="inv-muted" title="Sem a taxa de venda do Tesouro Direto agora; veja os avisos.">sem taxa</td>`;
	}
	return `<td class="inv-muted" title="Sem marcação a mercado: o resgate sai pelo valor na curva.">igual à curva</td>`;
}

function tabelaRF(rfs, semOperacoes, valorTotal) {
	const linhas = rfs.map((a) => {
		const s = a.situacao;
		const venceu = a.vencimento && a.vencimento <= hoje();
		return `<tr class="inv-clicavel" data-sym="${esc(a.sym)}" title="Ver e lançar aplicações e resgates de ${esc(a.nome)}">
			<td><i class="inv-quadro" style="background:${corAtivo(a.sym)}"></i>${esc(a.nome)}<small>${esc(a.tipo)}</small></td>
			<td>${esc(rentabilidadeTexto(a))}<small>${a.vencimento ? `${venceu ? "venceu" : "vence"} em ${dataLonga(a.vencimento)}` : "sem vencimento"}</small></td>
			<td>${moeda.format(s.aplicado)}</td>
			<td>${moeda.format(s.valor)}${diaTexto(a.rendeHoje ?? 0, s.valor ? (a.rendeHoje ?? 0) / s.valor : NaN, "Rendimento de hoje pela taxa contratada. Fim de semana não rende.")}<small>${pctPeso.format(s.valor / valorTotal)} da carteira</small></td>
			<td class="${sentido(s.rendimento)}">${seta(s.rendimento)}${moedaSinal.format(s.rendimento)}<small>${pctSinal.format(s.aplicado ? s.rendimento / s.aplicado : 0)}</small></td>
			<td title="${esc(regraRFTexto(a))}">${a.isento && s.imposto < 0.005 ? "isento" : `≈ ${moeda.format(s.imposto)}`}<small>líquido ${moeda.format(s.liquido)}</small></td>
			${celulaMercado(a)}
			<td class="inv-acao-linha"><button data-resgatar="${esc(a.sym)}" title="Registrar resgate de ${esc(a.nome)}">Resgatar</button></td>
		</tr>`;
	});
	for (const a of semOperacoes) {
		linhas.push(`<tr class="inv-clicavel" data-sym="${esc(a.sym)}" title="Lançar aplicações de ${esc(a.nome)}">
			<td><i class="inv-quadro" style="background:${corAtivo(a.sym)}"></i>${esc(a.nome)}<small>${esc(a.tipo)}</small></td>
			<td colspan="7" class="inv-muted">sem aplicações; clique para lançar</td>
		</tr>`);
	}
	return `<div class="inv-tabela-wrap"><table class="inv-tabela">
		<thead><tr><th>Título</th><th>Rentabilidade</th><th>Aplicado</th><th title="Pela taxa contratada, segurando até o vencimento">Valor na curva</th><th>Rendimento</th><th>IR + IOF hoje</th><th title="Tesouro Prefixado e IPCA+ pelo preço de mercado do dia">Se vender hoje</th><th></th></tr></thead>
		<tbody>${linhas.join("")}</tbody></table></div>`;
}

// ---------- categorias ----------

// Total vendido (quantidade × preço) de um tipo no mês, para a isenção mensal.
function vendasDoMes(rv, tipo, mes = hoje().slice(0, 7)) {
	return rv
		.filter((a) => a.tipo === tipo)
		.flatMap((a) => a.ops)
		.filter((o) => o.tipo === "venda" && o.data.startsWith(mes))
		.reduce((s, o) => s + o.qtd * o.preco, 0);
}

// Totais por tipo (Ação, FII, CDB…): só entra o tipo com posição aberta ou lucro realizado.
function resumirCategorias(rv, posicoes, rfs, proventos) {
	const mapa = new Map();
	const pegar = (a) => {
		if (!mapa.has(a.tipo)) {
			mapa.set(a.tipo, {
				nome: a.tipo,
				abertos: 0,
				investido: 0,
				valor: 0,
				dia: 0,
				baseDia: 0,
				realizado: 0,
				ir: 0,
				proventos: 0,
				proventos12: 0,
				aReceber: 0,
				lucroIsento: false,
				comCotacao: 0,
				semNegocio: 0,
			});
		}
		return mapa.get(a.tipo);
	};
	for (const a of rv) if (a.ops.length) pegar(a).realizado += a.pos.realizado;
	const corte = umAnoAtras();
	for (const p of proventos) {
		const c = pegar(p);
		if (!recebido(p)) {
			c.aReceber += p.total;
			continue;
		}
		c.proventos += p.total;
		if (p.data >= corte) c.proventos12 += p.total;
	}
	for (const p of posicoes) {
		const c = pegar(p);
		c.abertos++;
		c.investido += p.custo;
		c.valor += p.valor ?? p.custo;
		c.ir += p.irEstimado;
		if (p.isento && p.resultado > 0) c.lucroIsento = true;
		if (p.preco != null) {
			c.dia += p.dia;
			c.baseDia += p.valor;
			c.comCotacao++;
			if (p.semNegocio) c.semNegocio++;
		} else c.semPreco = true;
	}
	for (const a of rfs) {
		const c = pegar(a);
		c.realizado += a.situacao.realizado;
		if (a.situacao.valor > 0.005) {
			c.abertos++;
			c.investido += a.situacao.aplicado;
			c.valor += a.situacao.valor;
			c.ir += a.situacao.imposto;
			if (a.isento && a.situacao.rendimento > 0) c.lucroIsento = true;
			// O rendimento de hoje ainda não está no valor na curva; a base do % é o valor.
			c.dia += a.rendeHoje ?? 0;
			c.baseDia += a.situacao.valor + (a.rendeHoje ?? 0);
		}
	}
	const ordem = [...NOMES_TIPOS, ...NOMES_TIPOS_RF];
	return [...mapa.values()]
		.filter((c) => c.abertos || Math.abs(c.realizado) > 0.005 || c.proventos > 0.005 || c.aReceber > 0.005)
		.sort((a, b) => ordem.indexOf(a.nome) - ordem.indexOf(b.nome));
}

function tabelaCategorias(cats, valorCarteira) {
	const somar = (lista) =>
		lista.reduce(
			(t, c) => {
				for (const k of ["abertos", "investido", "valor", "dia", "baseDia", "realizado", "ir", "proventos", "proventos12", "aReceber", "comCotacao", "semNegocio"]) {
					t[k] += c[k];
				}
				t.lucroIsento ||= c.lucroIsento;
				return t;
			},
			{
				abertos: 0,
				investido: 0,
				valor: 0,
				dia: 0,
				baseDia: 0,
				realizado: 0,
				ir: 0,
				proventos: 0,
				proventos12: 0,
				aReceber: 0,
				lucroIsento: false,
				comCotacao: 0,
				semNegocio: 0,
			},
		);
	// "Lucro nas vendas" só aparece depois da primeira venda ou resgate.
	const comVendas = cats.some((c) => Math.abs(c.realizado) > 0.005);
	// IR se vender: o valor estimado, ou a alíquota da categoria com o motivo de não ter IR agora.
	const celulaIRCategoria = (c, total) => {
		const regra = REGRAS[c.nome];
		const rf = TIPOS_RF[c.nome];
		const aliquota = regra
			? `${taxaFmt.format(regra.ir)}%`
			: rf
				? rf.isento
					? "isento"
					: `${taxaFmt.format(FAIXAS_RF[0].ir)}% a ${taxaFmt.format(FAIXAS_RF[FAIXAS_RF.length - 1].ir)}%`
				: "";
		if (c.ir > 0.005) return `≈ ${moeda.format(c.ir)}${!total && aliquota ? `<small>${aliquota} sobre o lucro</small>` : ""}`;
		if (total) return c.lucroIsento ? "isento" : "—";
		const motivo = c.lucroIsento ? "isento este mês" : c.semPreco ? "sem cotação" : c.valor - c.investido <= 0.005 ? "sem lucro agora" : "";
		return `${aliquota || "—"}${motivo && aliquota !== "isento" ? `<small>${motivo}</small>` : ""}`;
	};
	const colunasDe = (c, total = false) => {
		const r = c.valor - c.investido;
		const diaPct = c.baseDia - c.dia ? c.dia / (c.baseDia - c.dia) : 0;
		// Nada da categoria negociou hoje (bolsa fechada) e não há renda fixa rendendo.
		const parado = c.comCotacao > 0 && c.semNegocio === c.comCotacao && !centavos(c.dia);
		return `<td>${moeda.format(c.investido)}</td>
			<td>${moeda.format(c.valor)}${c.baseDia ? (parado ? `<small>sem negócios hoje</small>` : diaTexto(c.dia, diaPct)) : ""}<small>${
				valorCarteira ? pctPeso.format(c.valor / valorCarteira) : "—"
			} da carteira</small></td>
			<td class="${sentido(r)}">${seta(r)}${moedaSinal.format(r)}<small>${pctSinal.format(c.investido ? r / c.investido : 0)}</small></td>
			${comVendas ? `<td class="${sentido(c.realizado)}">${Math.abs(c.realizado) > 0.005 ? moedaSinal.format(c.realizado) : "—"}</td>` : ""}
			<td>${c.proventos > 0.005 ? moeda.format(c.proventos) : "—"}${
				c.proventos > 0.005 && Math.abs(c.proventos - c.proventos12) > 0.005 ? `<small>${moeda.format(c.proventos12)} em 12 meses</small>` : ""
			}${c.aReceber > 0.005 ? `<small>+${moeda.format(c.aReceber)} a receber</small>` : ""}</td>
			<td>${celulaIRCategoria(c, total)}</td>`;
	};
	const linhas = cats
		.map(
			(c) => `<tr class="inv-clicavel" data-filtro="tipo:${esc(c.nome)}" title="Ver só ${esc(c.nome)}">
				<td>${esc(c.nome)}<small>${c.abertos} ${c.abertos === 1 ? "ativo" : "ativos"}</small></td>
				${colunasDe(c)}
			</tr>`,
		)
		.join("");
	const total = somar(cats);
	return `<div class="inv-tabela-wrap"><table class="inv-tabela inv-cat">
		<thead><tr><th>Categoria</th><th>Investido</th><th>Valor atual</th><th>Resultado</th>${
			comVendas ? `<th title="Lucro ou prejuízo das vendas e resgates já feitos (preço de venda menos o preço médio)">Lucro nas vendas</th>` : ""
		}<th>Proventos</th><th>IR se vender</th></tr></thead>
		<tbody>${linhas}</tbody>
		<tfoot><tr><td>Total<small>${total.abertos} ${total.abertos === 1 ? "ativo" : "ativos"}</small></td>${colunasDe(total, true)}</tr></tfoot>
	</table></div>`;
}

// Informações que importam para a seleção: imposto, isenção do mês, concentração,
// melhor e pior ativo e vencimentos de renda fixa.
function fatosDaSelecao({ rvSel, rfSel, itensSel, isolado, provSel = [], investidoSel = 0, inicioSel = null }) {
	const fatos = [];
	const nome = nomeDoFiltro(filtro);
	if (filtro.startsWith("tipo:")) {
		if (REGRAS[nome]) fatos.push(["Imposto", `${taxaFmt.format(REGRAS[nome].ir)}% sobre o lucro na venda, ${regraTexto(nome)}.`]);
		else if (TIPOS_RF[nome]) fatos.push(["Imposto", `${regraRFTexto({ isento: TIPOS_RF[nome].isento })}.`]);
	}
	const mes = hoje().slice(0, 7);
	const nomeMes = MESES_LONGOS[Number(mes.slice(5, 7)) - 1];
	for (const tipo of NOMES_TIPOS.filter((t) => REGRAS[t].isencao > 0 && rvSel.some((a) => a.tipo === t))) {
		const limite = REGRAS[tipo].isencao;
		const vendido = vendasDoMes(rvSel, tipo, mes);
		fatos.push([
			`Vendas de ${GRUPO_ISENCAO[tipo] ?? tipo} em ${nomeMes}`,
			vendido <= limite
				? `${moeda.format(vendido)} de ${moedaInteira.format(limite)}: dá para vender mais ${moeda.format(limite - vendido)} este mês sem IR.`
				: `${moeda.format(vendido)}, acima de ${moedaInteira.format(limite)}: o lucro das vendas deste mês paga IR.`,
		]);
	}
	const aReceber = somaAReceber(provSel);
	if (aReceber > 0.005) {
		const prox = proximoPagamento(provSel);
		const semData = provSel.filter((p) => !recebido(p) && !p.pagamento);
		fatos.push([
			"A receber",
			`${moeda.format(aReceber)}${prox ? `; próximo: ${prox.nome}, ${moeda.format(prox.total)} em ${dataLonga(prox.pagamento)}` : ""}${
				semData.length ? `; ${listaNomes([...new Set(semData.map((p) => p.nome))])} ainda sem data de pagamento` : ""
			}.`,
		]);
	}
	if (provSel.some(recebido)) {
		const p12 = somaProventos(provSel, umAnoAtras());
		const meses = inicioSel ? Math.min(12, Math.max(1, Math.round(diasCorridos(inicioSel, hoje()) / 30.44))) : 12;
		fatos.push([
			"Proventos em 12 meses",
			`${moeda.format(p12)}${investidoSel ? `, ${pctPeso.format(p12 / investidoSel)} do valor investido` : ""}; média de ${moeda.format(p12 / meses)} por mês${meses < 12 ? ` nos ${meses} ${meses === 1 ? "mês" : "meses"} em que você tem ativos` : ""}.`,
		]);
		const ultimo = provSel.filter(recebido).reduce((a, b) => (b.data > a.data ? b : a));
		fatos.push([
			"Último recebido",
			`${ultimo.nome}: ${moeda.format(ultimo.total)} ${ultimo.pagamento ? `em ${dataLonga(ultimo.pagamento)}` : `(data ex ${dataLonga(ultimo.data)})`}`,
		]);
	}
	if (isolado && itensSel.length > 1) {
		const totalSel = itensSel.reduce((s, i) => s + i.valor, 0);
		const maior = itensSel.reduce((a, b) => (b.valor > a.valor ? b : a));
		fatos.push(["Maior posição", `${maior.nome}, ${pctPeso.format(maior.valor / totalSel)} ${filtro === "tudo" ? "da carteira" : `de ${nome}`}`]);
		const comPreco = itensSel.filter((i) => i.temPreco && Number.isFinite(i.resultadoPct));
		if (comPreco.length > 1) {
			const melhor = comPreco.reduce((a, b) => (b.resultadoPct > a.resultadoPct ? b : a));
			const pior = comPreco.reduce((a, b) => (b.resultadoPct < a.resultadoPct ? b : a));
			fatos.push(["Melhor", `${melhor.nome} (${pctSinal.format(melhor.resultadoPct)}, ${moedaSinal.format(melhor.resultado)})`]);
			fatos.push(["Pior", `${pior.nome} (${pctSinal.format(pior.resultadoPct)}, ${moedaSinal.format(pior.resultado)})`]);
		}
	}
	const comVencimento = rfSel.filter((a) => a.vencimento).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
	const proximo = comVencimento.find((a) => a.vencimento >= hoje());
	const vencidos = comVencimento.filter((a) => a.vencimento < hoje());
	if (proximo) {
		fatos.push(["Próximo vencimento", `${proximo.nome} em ${dataLonga(proximo.vencimento)} (daqui a ${diasCorridos(hoje(), proximo.vencimento)} dias)`]);
	}
	if (vencidos.length) fatos.push(["Já venceram", `${listaNomes(vencidos.map((a) => a.nome))}; lance o resgate para parar de contar rendimento.`]);
	return fatos;
}

// ---------- janelas ----------

function abrirJanela(titulo) {
	aplicarEstilo();
	const caixa = document.createElement("div");
	caixa.className = "modal-container mod-dim inv-modal";
	caixa.innerHTML = `<div class="modal-bg"></div><div class="modal"><div class="modal-close-button" role="button" aria-label="Fechar">✕</div><div class="modal-header"><div class="modal-title"></div></div><div class="modal-content"></div></div>`;
	const tituloEl = caixa.querySelector(".modal-title");
	tituloEl.textContent = titulo;
	document.body.appendChild(caixa);
	function tecla(e) {
		if (e.key === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			fechar();
		}
	}
	function fechar() {
		caixa.remove();
		document.removeEventListener("keydown", tecla, true);
	}
	document.addEventListener("keydown", tecla, true);
	caixa.querySelector(".modal-bg").addEventListener("click", fechar);
	caixa.querySelector(".modal-close-button").addEventListener("click", fechar);
	return { titulo: tituloEl, corpo: caixa.querySelector(".modal-content"), fechar };
}

const opcoes = (lista, atual) => lista.map((t) => `<option ${t === atual ? "selected" : ""}>${esc(t)}</option>`).join("");

// Formulário de compra e venda. Quantidade, preço e valor total se completam: com dois
// deles preenchidos o terceiro sai sozinho (em cripto, quando você só sabe quanto pagou).
function formOperacaoRV({ modo = "compra", comModo = true, precoAtual = null, cripto = false } = {}) {
	return `${
		comModo
			? `<div class="inv-botoes inv-modo"><button data-modo="compra" class="${modo === "compra" ? "ativo" : ""}">Comprar</button><button data-modo="venda" class="${modo === "venda" ? "ativo" : ""}">Vender</button></div>`
			: ""
	}
	<input type="hidden" data-campo="tipo" value="${modo}">
	<div class="inv-form">
		<label>Data<input type="date" data-campo="data" value="${hoje()}"></label>
		<label>Quantidade<input type="text" inputmode="decimal" data-campo="qtd" placeholder="${cripto ? "ex.: 0,00025" : "ex.: 10"}"></label>
		<label><span data-rotulo-preco>Preço por ${cripto ? "moeda" : "cota"} (R$)</span><input type="text" inputmode="decimal" data-campo="preco" placeholder="${precoAtual ? esc(precoDigitado(precoAtual)) : "ex.: 120,50"}"></label>
		<label>Valor total (R$)<input type="text" inputmode="decimal" data-campo="valor" placeholder="quantidade × preço"></label>
		<label>Taxas (R$)<input type="text" inputmode="decimal" data-campo="taxas" placeholder="0"></label>
	</div>
	<div class="inv-form-info"></div>
	<div class="inv-form-rodape"><span class="inv-total"></span><span class="inv-erro"></span></div>`;
}

function formOperacaoRF({ modo = "aplicacao", comModo = true } = {}) {
	return `${
		comModo
			? `<div class="inv-botoes inv-modo"><button data-modo="aplicacao" class="${modo === "aplicacao" ? "ativo" : ""}">Aplicar</button><button data-modo="resgate" class="${modo === "resgate" ? "ativo" : ""}">Resgatar</button></div>`
			: ""
	}
	<input type="hidden" data-campo="tipo" value="${modo}">
	<div class="inv-form">
		<label>Data<input type="date" data-campo="data" value="${hoje()}"></label>
		<label>Valor (R$)<input type="text" inputmode="decimal" data-campo="valor" placeholder="ex.: 1.000,00"></label>
	</div>
	<div class="inv-form-info"></div>
	<div class="inv-form-rodape"><span class="inv-total"></span><span class="inv-erro"></span></div>`;
}

const valorCampo = (el, c) => el.querySelector(`[data-campo="${c}"]`)?.value ?? "";

function lerFormularioRV(el) {
	const op = {
		tipo: valorCampo(el, "tipo") === "venda" ? "venda" : "compra",
		data: lerData(valorCampo(el, "data")),
		qtd: numero(valorCampo(el, "qtd")),
		preco: numero(valorCampo(el, "preco")),
		taxas: valorCampo(el, "taxas").trim() ? numero(valorCampo(el, "taxas")) : 0,
	};
	if (!op.data) return { erro: "Informe a data." };
	if (!(op.qtd > 0)) return { erro: "Informe a quantidade, ou o valor total e o preço (use vírgula para frações, ex.: 0,0015)." };
	if (!(op.preco > 0)) return { erro: "Informe o preço, ou o valor total e a quantidade." };
	if (!(op.taxas >= 0)) return { erro: "Taxas inválidas." };
	return { op };
}

function lerFormularioRF(el) {
	const op = {
		tipo: valorCampo(el, "tipo") === "resgate" ? "resgate" : "aplicacao",
		data: lerData(valorCampo(el, "data")),
		valor: numero(valorCampo(el, "valor")),
	};
	if (!op.data) return { erro: "Informe a data." };
	if (!(op.valor > 0)) return { erro: "Informe o valor." };
	return { op };
}

// Botões Comprar/Vender (ou Aplicar/Resgatar): trocam o tipo da operação.
function ligarModo(el, aoMudar) {
	el.querySelectorAll("[data-modo]").forEach((b) =>
		b.addEventListener("click", () => {
			el.querySelector('[data-campo="tipo"]').value = b.dataset.modo;
			el.querySelectorAll("[data-modo]").forEach((x) => x.classList.toggle("ativo", x === b));
			aoMudar(b.dataset.modo);
		}),
	);
}

// Completa quantidade, preço ou valor total e mostra o total; na venda, mostra quanto
// você tem, um atalho para vender tudo e o lucro e o IR estimados.
function ligarFormRV(el, { posicao = null, tipoAtivo = "Outro", vendidoNoMes = 0, aoMudarModo = () => {} } = {}) {
	const campo = (c) => el.querySelector(`[data-campo="${c}"]`);
	const formatarPreco = (v) => (v >= 0.01 ? numeroCentavos.format(v) : numeroTabela.format(Number(v.toPrecision(6))));
	let editados = [];
	const completar = (editado) => {
		editados = [editado, ...editados.filter((c) => c !== editado)].slice(0, 2);
		const q = numero(campo("qtd").value);
		const p = numero(campo("preco").value);
		const v = numero(campo("valor").value);
		const alvo = ["qtd", "preco", "valor"].find((c) => !editados.includes(c));
		if (alvo === "valor" && q > 0 && p > 0) campo("valor").value = numeroCentavos.format(q * p);
		if (alvo === "qtd" && v > 0 && p > 0) campo("qtd").value = qtdFmt.format(Number((v / p).toPrecision(10)));
		if (alvo === "preco" && v > 0 && q > 0) campo("preco").value = formatarPreco(v / q);
	};
	const info = el.querySelector(".inv-form-info");
	const atualizar = () => {
		const venda = campo("tipo").value === "venda";
		const q = numero(campo("qtd").value);
		const p = numero(campo("preco").value);
		const t = numero(campo("taxas").value) || 0;
		el.querySelector(".inv-total").textContent =
			q > 0 && p > 0 ? `${venda ? "Você recebe" : "Total com taxas"}: ${moeda.format(q * p + (venda ? -t : t))}` : "";
		if (venda && posicao) {
			const medio = posicao.qtd > 0 ? posicao.custo / posicao.qtd : 0;
			let estimativa = "";
			if (q > 0 && p > 0) {
				const lucro = q * p - t - q * medio;
				const regra = REGRAS[tipoAtivo] ?? REGRAS.Outro;
				const isento = regra.isencao > 0 && vendidoNoMes + q * p <= regra.isencao;
				const ir =
					lucro <= 0
						? "prejuízo, sem IR"
						: isento
							? `isento (vendas de ${GRUPO_ISENCAO[tipoAtivo] ?? tipoAtivo} no mês até ${moedaInteira.format(regra.isencao)})`
							: `IR ≈ ${moeda.format((lucro * regra.ir) / 100)} (${taxaFmt.format(regra.ir)}%)`;
				estimativa = `<br>Lucro ≈ <b class="${sentido(lucro)}">${moedaSinal.format(lucro)}</b> sobre o preço médio de ${precoUnit(medio)} · ${esc(ir)}`;
			}
			info.innerHTML = `Você tem ${qtdFmt.format(posicao.qtd)} · <a href="#" data-acao="vender-tudo">vender tudo</a>${estimativa}`;
			info.querySelector('[data-acao="vender-tudo"]').addEventListener("click", (e) => {
				e.preventDefault();
				campo("qtd").value = qtdFmt.format(posicao.qtd);
				completar("qtd");
				atualizar();
			});
		} else if (tipoAtivo === "Cripto") {
			info.textContent = "Sabe só quanto pagou? Preencha o valor total e o preço da moeda no dia; a quantidade sai sozinha.";
		} else {
			info.textContent = "";
		}
	};
	["qtd", "preco", "valor"].forEach((c) =>
		campo(c).addEventListener("input", () => {
			completar(c);
			atualizar();
		}),
	);
	campo("taxas").addEventListener("input", atualizar);
	ligarModo(el, (modo) => {
		aoMudarModo(modo);
		atualizar();
	});
	atualizar();
	return { atualizar, mudarTipo: (tipo) => ((tipoAtivo = tipo), atualizar()) };
}

// Aplicar/Resgatar; no resgate mostra o saldo e um atalho para resgatar tudo.
function ligarFormRF(el, { saldo = null, aoMudarModo = () => {} } = {}) {
	const info = el.querySelector(".inv-form-info");
	const atualizar = () => {
		const resgate = valorCampo(el, "tipo") === "resgate";
		if (resgate && saldo != null) {
			info.innerHTML = `Saldo hoje: ${moeda.format(saldo)} · <a href="#" data-acao="resgatar-tudo">resgatar tudo</a>`;
			info.querySelector('[data-acao="resgatar-tudo"]').addEventListener("click", (e) => {
				e.preventDefault();
				el.querySelector('[data-campo="valor"]').value = numeroCentavos.format(saldo);
			});
		} else info.textContent = "";
	};
	ligarModo(el, (modo) => {
		aoMudarModo(modo);
		atualizar();
	});
	atualizar();
}

const mostrarErro = (el, texto) => {
	const e = el.querySelector(".inv-erro");
	if (e) e.textContent = texto;
};

// Botão de excluir com confirmação no segundo clique.
function ligarExclusao(corpo, ops, arquivo, aoMudar, ondeErro) {
	corpo.querySelectorAll("[data-excluir]").forEach((botao) =>
		botao.addEventListener("click", async () => {
			if (!botao.classList.contains("inv-confirmar")) {
				botao.classList.add("inv-confirmar");
				botao.textContent = "Confirmar";
				return;
			}
			try {
				await obs.vault.process(arquivo, (t) => removerOperacao(t, ops[Number(botao.dataset.excluir)]));
			} catch (erro) {
				mostrarErro(ondeErro, erro.message);
				return;
			}
			agendar();
			await aoMudar();
		}),
	);
}

function ligarAbrirNota(corpo, janela, arquivo) {
	corpo.querySelector('[data-acao="abrir-nota"]').addEventListener("click", (e) => {
		e.preventDefault();
		janela.fechar();
		obs.workspace.openLinkText(arquivo.path, notaPainel?.path ?? "", false);
	});
}

// `modo` abre o formulário já em venda ("venda") ou resgate ("resgate").
async function abrirAtivo(arquivo, { modo = null } = {}) {
	const janela = abrirJanela("");
	let primeiraVez = true;
	const montar = async () => {
		const ativo = montarAtivo(arquivo, await obs.vault.read(arquivo));
		const inicial = primeiraVez ? modo : null;
		primeiraVez = false;
		await (ativo.classe === "rf" ? montarRF(janela, ativo, montar, inicial) : montarRV(janela, ativo, montar, inicial));
	};
	try {
		await montar();
	} catch (erro) {
		janela.corpo.textContent = `Não consegui abrir o ativo: ${erro?.message ?? erro}`;
		console.error("investimentos", erro);
	}
}

async function montarRV(janela, ativo, montar, modoInicial = null) {
	const arquivo = ativo.arquivo;
	const avisos = [...ativo.avisos];
	const pos = posicaoDe(ativo, avisos);
	const buscaProventos = ativo.ops.length && ativo.tipo !== "Cripto";
	const [q, listaYahoo, listaB3] = await Promise.all([
		cotacaoAtual(ativo.sym),
		buscaProventos ? proventosYahoo(ativo.sym, ativo.ops[0].data) : null,
		buscaProventos ? proventosB3(ativo.nome, ativo.tipo) : null,
	]);
	const provAtivo = buscaProventos ? proventosDoAtivo(ativo, listaYahoo, listaB3) : [];
	const falhouProventos = buscaProventos && !listaYahoo && !listaB3?.length;
	const totalProventos = somaProventos(provAtivo);
	const aReceberAtivo = somaAReceber(provAtivo);
	const proximoAtivo = proximoPagamento(provAtivo);
	const valor = q && pos.qtd > 0 ? pos.qtd * q.price : null;
	const resultado = valor != null ? valor - pos.custo : null;
	janela.titulo.textContent = ativo.nome;
	janela.corpo.innerHTML = `
		<div class="inv-cab">
			<label>Tipo <select data-campo="tipo-ativo">${opcoes(NOMES_TIPOS, ativo.tipo)}</select></label>
			<span>IR na venda: <b>${taxaFmt.format(ativo.ir)}%</b> sobre o lucro, ${esc(regraTexto(ativo.tipo))}</span>
			<a href="#" data-acao="abrir-nota">Abrir nota do ativo</a>
		</div>
		<div class="inv-mini">
			${tile("Quantidade", qtdFmt.format(pos.qtd))}
			${tile("Preço médio", pos.qtd > 0 ? precoUnit(pos.custo / pos.qtd) : "—")}
			${tile("Cotação", q ? precoUnit(q.price) : "—", q?.origem ? `${precoEm(q.origem.price, q.origem.currency)} · ${nomeMoeda(q.origem.currency)} a ${precoUnit(q.cambio.price)}` : "")}
			${tile("Resultado", resultado != null ? valorColorido(resultado) : "—", resultado != null && pos.custo ? `<span class="${sentido(resultado)}">${pctSinal.format(resultado / pos.custo)}</span>` : "")}
			${pos.realizado ? tile("Lucro nas vendas", valorColorido(pos.realizado), "preço de venda menos o preço médio") : ""}
			${
				totalProventos > 0.005
					? tile(
							"Proventos",
							moeda.format(totalProventos),
							Math.abs(totalProventos - somaProventos(provAtivo, umAnoAtras())) > 0.005
								? `${moeda.format(somaProventos(provAtivo, umAnoAtras()))} em 12 meses`
								: "desde a primeira compra",
						)
					: ""
			}
			${
				aReceberAtivo > 0.005
					? tile("A receber", moeda.format(aReceberAtivo), proximoAtivo ? `próximo em ${dataLonga(proximoAtivo.pagamento)}` : "sem data de pagamento ainda")
					: ""
			}
		</div>
		${avisos.length ? `<div class="inv-avisos">${avisos.map((a) => `<div>⚠️ ${esc(a)}</div>`).join("")}</div>` : ""}
		<div>
			<div class="inv-titulo">Operações</div>
			${
				ativo.ops.length
					? `<div class="inv-tabela-wrap"><table class="inv-tabela">
						<thead><tr><th>Data</th><th>Tipo</th><th>Qtd</th><th>Preço</th><th>Total</th><th></th></tr></thead>
						<tbody>${ativo.ops
							.map(
								(op, i) => `<tr>
									<td style="font-weight:400">${dataLonga(op.data)}</td>
									<td>${op.tipo === "venda" ? "Venda" : "Compra"}</td>
									<td>${qtdFmt.format(op.qtd)}</td>
									<td>${precoUnit(op.preco)}</td>
									<td>${moeda.format(op.qtd * op.preco + (op.tipo === "venda" ? -op.taxas : op.taxas))}${
										op.taxas ? `<small>${moeda.format(op.taxas)} de taxas</small>` : ""
									}</td>
									<td><button data-excluir="${i}">Excluir</button></td>
								</tr>`,
							)
							.join("")}</tbody></table></div>`
					: `<div class="inv-vazio">Nenhuma operação ainda.</div>`
			}
		</div>
		${
			provAtivo.length
				? `<div>
			<div class="inv-titulo">Proventos <span class="inv-rotulo">${moeda.format(totalProventos)} recebidos${
				aReceberAtivo > 0.005 ? ` · ${moeda.format(aReceberAtivo)} a receber` : ""
			}</span></div>
			${tabelaProventos(provAtivo, { comAtivo: false, comSituacao: true })}
		</div>`
				: falhouProventos
					? `<div class="inv-nota">Não consegui buscar os proventos na B3 nem no Yahoo Finance agora.</div>`
					: ""
		}
		<div class="inv-nova">
			<div class="inv-titulo">Nova operação</div>
			${formOperacaoRV({ modo: modoInicial === "venda" && pos.qtd > 0 ? "venda" : "compra", precoAtual: q?.price, cripto: ativo.tipo === "Cripto" })}
			<div class="inv-acoes"><button class="mod-cta" data-acao="adicionar"></button></div>
		</div>`;

	const corpo = janela.corpo;
	const nova = corpo.querySelector(".inv-nova");
	const botaoAdicionar = corpo.querySelector('[data-acao="adicionar"]');
	const rotuloBotao = (modo) => (botaoAdicionar.textContent = modo === "venda" ? "Registrar venda" : "Registrar compra");
	rotuloBotao(valorCampo(nova, "tipo"));
	ligarFormRV(nova, {
		posicao: pos,
		tipoAtivo: ativo.tipo,
		vendidoNoMes: vendasDoMes(ultimosAtivos.filter((a) => a.classe === "rv"), ativo.tipo),
		aoMudarModo: rotuloBotao,
	});
	if (modoInicial === "venda") {
		nova.scrollIntoView({ block: "nearest" });
		nova.querySelector('[data-campo="qtd"]').focus();
	}
	ligarAbrirNota(corpo, janela, arquivo);
	ligarExclusao(corpo, ativo.ops, arquivo, montar, nova);
	corpo.querySelector('[data-campo="tipo-ativo"]').addEventListener("change", async (e) => {
		await obs.vault.process(arquivo, (t) => definirFrontmatter(t, { tipo: e.target.value }));
		agendar();
		await montar();
	});
	corpo.querySelector('[data-acao="adicionar"]').addEventListener("click", async () => {
		const { op, erro } = lerFormularioRV(nova);
		if (erro) return mostrarErro(nova, erro);
		if (op.tipo === "venda") {
			const ate = posicaoDe({ sym: ativo.sym, ops: ativo.ops.filter((o) => o.data <= op.data) });
			if (op.qtd > ate.qtd + 1e-9) return mostrarErro(nova, `Em ${dataLonga(op.data)} você tinha ${qtdFmt.format(ate.qtd)}.`);
		}
		await obs.vault.process(arquivo, (t) => inserirOperacao(t, op, false));
		agendar();
		await montar();
	});
}

async function montarRF(janela, ativo, montar, modoInicial = null) {
	const arquivo = ativo.arquivo;
	const avisos = [...ativo.avisos];
	let s = null;
	let m = null;
	let indices = null;
	if (ativo.ops.length) {
		const [ind, taxas] = await Promise.all([
			carregarIndices([ativo]),
			TIPOS_MERCADO.has(ativo.tipo) ? taxasTesouro() : null,
		]);
		indices = ind;
		s = situacaoRF(ativo, indices.fator(ativo), hoje(), avisos);
		m = mercadoRF(ativo, indices.fator(ativo), taxas, hoje());
	}
	janela.titulo.textContent = ativo.nome;
	janela.corpo.innerHTML = `
		<div class="inv-form">
			<label>Tipo<select data-campo="tipo-rf">${opcoes(NOMES_TIPOS_RF, ativo.tipo)}</select></label>
			<label>Indexador<select data-campo="indexador">${opcoes(Object.keys(INDEXADORES), ativo.indexador)}</select></label>
			<label><span data-rotulo-taxa>Taxa (${INDEXADORES[ativo.indexador].rotulo})</span><input type="text" inputmode="decimal" data-campo="taxa" value="${esc(taxaFmt.format(ativo.taxa))}"></label>
			<label>Vencimento<input type="date" data-campo="vencimento" value="${ativo.vencimento ?? ""}"></label>
		</div>
		<div class="inv-cab">
			<span>${esc(regraRFTexto(ativo))}</span>
			<button data-acao="salvar-dados">Salvar dados do título</button>
			<a href="#" data-acao="abrir-nota">Abrir nota do ativo</a>
		</div>
		${
			s
				? `<div class="inv-mini">
			${tile("Aplicado", moeda.format(s.aplicado))}
			${tile("Valor na curva", moeda.format(s.valor))}
			${tile("Rendimento", valorColorido(s.rendimento), s.aplicado ? `<span class="${sentido(s.rendimento)}">${pctSinal.format(s.rendimento / s.aplicado)}</span>` : "")}
			${
				m
					? tile(
							"Se vender hoje",
							moeda.format(m.liquido),
							`<span class="${sentido(m.rendimento)}">${moedaSinal.format(m.rendimento)}</span> · taxa de venda ${taxaFmt.format(m.taxa)}% em ${dataLonga(m.data)}`,
						)
					: tile("Se resgatar hoje", moeda.format(s.liquido), `IR + IOF ≈ ${moeda.format(s.imposto)}`)
			}
		</div>
		<div class="inv-nota">${esc(indices.descricao)}</div>`
				: ""
		}
		${avisos.length ? `<div class="inv-avisos">${avisos.map((a) => `<div>⚠️ ${esc(a)}</div>`).join("")}</div>` : ""}
		<div>
			<div class="inv-titulo">Aplicações e resgates</div>
			${
				ativo.ops.length
					? `<div class="inv-tabela-wrap"><table class="inv-tabela">
						<thead><tr><th>Data</th><th>Tipo</th><th>Valor</th><th></th></tr></thead>
						<tbody>${ativo.ops
							.map(
								(op, i) => `<tr>
									<td style="font-weight:400">${dataLonga(op.data)}</td>
									<td>${op.tipo === "resgate" ? "Resgate" : "Aplicação"}</td>
									<td>${moeda.format(op.valor)}</td>
									<td><button data-excluir="${i}">Excluir</button></td>
								</tr>`,
							)
							.join("")}</tbody></table></div>`
					: `<div class="inv-vazio">Nenhuma aplicação ainda.</div>`
			}
		</div>
		<div class="inv-nova">
			<div class="inv-titulo">Nova operação</div>
			${formOperacaoRF({ modo: modoInicial === "resgate" && s?.valor > 0.005 ? "resgate" : "aplicacao" })}
			<div class="inv-acoes"><button class="mod-cta" data-acao="adicionar"></button></div>
		</div>`;

	const corpo = janela.corpo;
	const nova = corpo.querySelector(".inv-nova");
	const botaoAdicionar = corpo.querySelector('[data-acao="adicionar"]');
	const rotuloBotao = (modo) => (botaoAdicionar.textContent = modo === "resgate" ? "Registrar resgate" : "Registrar aplicação");
	rotuloBotao(valorCampo(nova, "tipo"));
	ligarFormRF(nova, { saldo: s?.valor ?? null, aoMudarModo: rotuloBotao });
	if (modoInicial === "resgate") {
		nova.scrollIntoView({ block: "nearest" });
		nova.querySelector('[data-campo="valor"]').focus();
	}
	ligarAbrirNota(corpo, janela, arquivo);
	ligarExclusao(corpo, ativo.ops, arquivo, montar, nova);
	ligarCamposRF(corpo);
	corpo.querySelector('[data-acao="salvar-dados"]').addEventListener("click", async () => {
		const dados = lerDadosRF(corpo);
		if (dados.erro) return mostrarErro(nova, dados.erro);
		await obs.vault.process(arquivo, (t) =>
			definirFrontmatter(t, {
				classe: "renda fixa",
				tipo: dados.tipo,
				indexador: dados.indexador,
				taxa: taxaFmt.format(dados.taxa),
				vencimento: dados.vencimento ?? "",
			}),
		);
		agendar();
		await montar();
	});
	corpo.querySelector('[data-acao="adicionar"]').addEventListener("click", async () => {
		const { op, erro } = lerFormularioRF(nova);
		if (erro) return mostrarErro(nova, erro);
		if (op.tipo === "resgate") {
			const ind = indices ?? (await carregarIndices([ativo]));
			const saldo = ativo.ops.length ? situacaoRF(ativo, ind.fator(ativo), op.data).valor : 0;
			if (op.valor > saldo + 0.01) return mostrarErro(nova, `Em ${dataLonga(op.data)} o saldo era ${moeda.format(saldo)}.`);
		}
		await obs.vault.process(arquivo, (t) => inserirOperacao(t, op, true));
		agendar();
		await montar();
	});
}

// Campos de tipo, indexador e taxa do título de renda fixa.
function ligarCamposRF(el, aoMudar = () => {}) {
	const tipo = el.querySelector('[data-campo="tipo-rf"]');
	const indexador = el.querySelector('[data-campo="indexador"]');
	const taxa = el.querySelector('[data-campo="taxa"]');
	const rotulo = el.querySelector("[data-rotulo-taxa]");
	const atualizarRotulo = () => {
		rotulo.textContent = `Taxa (${INDEXADORES[indexador.value].rotulo})`;
		const padrao = INDEXADORES[indexador.value].padrao;
		taxa.placeholder = padrao ? taxaFmt.format(padrao) : "ex.: 12,5";
	};
	tipo.addEventListener("change", () => {
		indexador.value = TIPOS_RF[tipo.value].indexador;
		atualizarRotulo();
		aoMudar();
	});
	indexador.addEventListener("change", () => {
		atualizarRotulo();
		aoMudar();
	});
	atualizarRotulo();
}

function lerDadosRF(el) {
	const indexador = valorCampo(el, "indexador");
	const textoTaxa = valorCampo(el, "taxa").trim();
	const taxa = textoTaxa ? numero(textoTaxa) : INDEXADORES[indexador].padrao;
	if (!(taxa > 0)) return { erro: `Informe a taxa (${INDEXADORES[indexador].rotulo}).` };
	return { tipo: valorCampo(el, "tipo-rf"), indexador, taxa, vencimento: lerData(valorCampo(el, "vencimento")) };
}

let ultimosAtivos = [];

function novoAtivo() {
	const janela = abrirJanela("Novo ativo");
	const corpo = janela.corpo;
	corpo.innerHTML = `
		<div class="inv-botoes"><button data-classe="rv" class="ativo">Renda variável</button><button data-classe="rf">Renda fixa</button></div>
		<div data-area></div>`;
	const area = corpo.querySelector("[data-area]");
	const trocar = (classe) => {
		corpo.querySelectorAll("[data-classe]").forEach((b) => b.classList.toggle("ativo", b.dataset.classe === classe));
		if (classe === "rf") novoRF(area, janela);
		else novoRV(area, janela);
	};
	corpo.querySelectorAll("[data-classe]").forEach((b) => b.addEventListener("click", () => trocar(b.dataset.classe)));
	trocar("rv");
}

function novoRV(area, janela) {
	area.innerHTML = `
		<div class="inv-form">
			<label>Código do ativo<input type="text" data-campo="ticker" placeholder="BOVA11, PETR4, HGLG11, BTC…" autocomplete="off"></label>
			<label>Tipo<select data-campo="tipo-ativo">${opcoes(NOMES_TIPOS)}</select></label>
		</div>
		<div class="inv-dica-ativo"></div>
		<div class="inv-nova">
			<div class="inv-titulo">Primeira compra</div>
			${formOperacaoRV({ comModo: false })}
		</div>
		<div class="inv-acoes"><button class="mod-cta" data-acao="salvar">Salvar ativo</button></div>`;
	const campoTicker = area.querySelector('[data-campo="ticker"]');
	const campoTipo = area.querySelector('[data-campo="tipo-ativo"]');
	const dica = area.querySelector(".inv-dica-ativo");
	const nova = area.querySelector(".inv-nova");
	const formulario = ligarFormRV(nova);
	// Cripto pede "preço por moeda" e ganha a dica de preencher pelo valor pago.
	const ajustarAoTipo = () => {
		nova.querySelector("[data-rotulo-preco]").textContent = campoTipo.value === "Cripto" ? "Preço por moeda (R$)" : "Preço por cota (R$)";
		formulario.mudarTipo(campoTipo.value);
	};
	let tipoEscolhido = false;
	let cotacaoTexto = "";
	let espera = null;
	let consulta = 0;

	const mostrarDica = () => {
		if (!campoTicker.value.trim()) {
			dica.textContent = "";
			return;
		}
		const tipo = campoTipo.value;
		dica.innerHTML = `IR na venda: <b>${taxaFmt.format(REGRAS[tipo].ir)}%</b> sobre o lucro, ${esc(regraTexto(tipo))}${
			cotacaoTexto ? ` · ${esc(cotacaoTexto)}` : ""
		}`;
	};
	campoTipo.addEventListener("change", () => {
		tipoEscolhido = true;
		ajustarAoTipo();
		mostrarDica();
	});
	// O tipo e o IR vêm do código; a cotação confirma que o Yahoo conhece o ativo.
	campoTicker.addEventListener("input", () => {
		const pos = campoTicker.selectionStart;
		campoTicker.value = campoTicker.value.toUpperCase();
		campoTicker.setSelectionRange?.(pos, pos);
		const texto = campoTicker.value.trim();
		const { sym, nome } = simbolo(texto || "X");
		if (!tipoEscolhido) {
			campoTipo.value = classificar(nome, sym);
			ajustarAoTipo();
		}
		cotacaoTexto = texto && api ? "buscando cotação…" : "";
		mostrarDica();
		clearTimeout(espera);
		if (!texto || !api) return;
		const n = ++consulta;
		espera = setTimeout(async () => {
			const q = await cotacaoAtual(sym);
			if (n !== consulta) return;
			cotacaoTexto = q ? `cotação agora: ${precoUnit(q.price)}` : "não achei esse código no Yahoo Finance";
			if (q) nova.querySelector('[data-campo="preco"]').placeholder = precoDigitado(q.price);
			mostrarDica();
		}, 600);
	});

	area.querySelector('[data-acao="salvar"]').addEventListener("click", async () => {
		const texto = campoTicker.value.trim();
		if (!/^[A-Z0-9.\-^=]+$/.test(texto)) return mostrarErro(nova, "Informe o código do ativo (ex.: BOVA11).");
		const { op, erro } = lerFormularioRV(nova);
		if (erro) return mostrarErro(nova, erro);
		const { sym, nome } = simbolo(texto);
		const caminho = `${CFG.pasta}/${nomeArquivo(nome)}.md`;
		const existente = ultimosAtivos.find((a) => a.sym === sym)?.arquivo ?? obs.vault.getAbstractFileByPath(caminho);
		try {
			if (existente) await obs.vault.process(existente, (t) => inserirOperacao(t, op, false));
			else {
				if (!obs.vault.getAbstractFileByPath(CFG.pasta)) await obs.vault.createFolder(CFG.pasta);
				await obs.vault.create(caminho, notaRV(nome, campoTipo.value, op));
			}
		} catch (e) {
			return mostrarErro(nova, `Não consegui salvar: ${e?.message ?? e}`);
		}
		janela.fechar();
		agendar();
	});
	campoTicker.focus();
}

function novoRF(area, janela) {
	area.innerHTML = `
		<div class="inv-form">
			<label>Nome do título<input type="text" data-campo="nome" placeholder="ex.: CDB Banco Inter 2028" autocomplete="off"></label>
			<label>Tipo<select data-campo="tipo-rf">${opcoes(NOMES_TIPOS_RF, "CDB")}</select></label>
			<label>Indexador<select data-campo="indexador">${opcoes(Object.keys(INDEXADORES), "CDI")}</select></label>
			<label><span data-rotulo-taxa>Taxa</span><input type="text" inputmode="decimal" data-campo="taxa"></label>
			<label>Vencimento<input type="date" data-campo="vencimento"></label>
		</div>
		<div class="inv-dica-ativo"></div>
		<div class="inv-nova">
			<div class="inv-titulo">Primeira aplicação</div>
			${formOperacaoRF({ comModo: false })}
		</div>
		<div class="inv-acoes"><button class="mod-cta" data-acao="salvar">Salvar título</button></div>`;
	const dica = area.querySelector(".inv-dica-ativo");
	const nova = area.querySelector(".inv-nova");
	const mostrarDica = () => {
		const tipo = valorCampo(area, "tipo-rf");
		dica.textContent = regraRFTexto({ isento: TIPOS_RF[tipo].isento });
	};
	ligarCamposRF(area, mostrarDica);
	mostrarDica();
	area.querySelector('[data-acao="salvar"]').addEventListener("click", async () => {
		const nome = valorCampo(area, "nome").trim();
		if (!nome) return mostrarErro(nova, "Dê um nome ao título (ex.: CDB Banco Inter 2028).");
		const dados = lerDadosRF(area);
		if (dados.erro) return mostrarErro(nova, dados.erro);
		const { op, erro } = lerFormularioRF(nova);
		if (erro) return mostrarErro(nova, erro);
		const caminho = `${CFG.pasta}/${nomeArquivo(nome)}.md`;
		if (obs.vault.getAbstractFileByPath(caminho)) return mostrarErro(nova, "Já existe um título com esse nome; abra ele pela tabela.");
		try {
			if (!obs.vault.getAbstractFileByPath(CFG.pasta)) await obs.vault.createFolder(CFG.pasta);
			await obs.vault.create(caminho, notaRF(nome, dados, op));
		} catch (e) {
			return mostrarErro(nova, `Não consegui salvar: ${e?.message ?? e}`);
		}
		janela.fechar();
		agendar();
	});
	area.querySelector('[data-campo="nome"]').focus();
}

// ---------- aba Mercado ----------

// Indicadores que mexem com os investimentos. Os do Yahoo vêm pelo Stonks; CDI, Selic
// e IPCA vêm do Banco Central. `liga` diz quais ativos seus andam junto com cada um.
const ETFS_EXTERIOR = ["IVVB11", "SPXI11", "SPXB11", "NASD11", "ACWI11", "WRLD11", "EURP11", "XINA11", "TECK11", "GOLD11", "HASH11", "QBTC11", "BITH11", "ETHE11", "QETH11"];
const INDICADORES = [
	{ grupo: "Juros e inflação", nome: "CDI", bcb: "cdi", sobre: "Quanto rende a renda fixa pós-fixada.", liga: { indexadores: ["CDI"] } },
	{ grupo: "Juros e inflação", nome: "Selic", bcb: "selic", sobre: "Juro básico; quando sobe, costuma pesar em ações e FIIs.", liga: { indexadores: ["Selic"], tipos: ["FII"] } },
	{ grupo: "Juros e inflação", nome: "IPCA (12 meses)", bcb: "ipca", sobre: "Inflação oficial; corrige o Tesouro IPCA+.", liga: { indexadores: ["IPCA"] } },
	{ grupo: "Moedas", nome: "Dólar", sym: "USDBRL=X", sobre: "BDRs, ETFs de fora, ouro e cripto ficam mais caros em reais quando ele sobe.", liga: { tipos: ["BDR", "Cripto"], tickers: ETFS_EXTERIOR } },
	{ grupo: "Moedas", nome: "Euro", sym: "EURBRL=X", sobre: "Moeda da zona do euro em reais.", liga: { tickers: ["EURP11"] } },
	{ grupo: "Moedas", nome: "Bitcoin", sym: "BTC-USD", emReais: true, sobre: "Maior criptomoeda, em reais.", liga: { tickers: ["BTC", "HASH11", "QBTC11", "BITH11"] } },
	{ grupo: "Índices", nome: "Ibovespa", sym: "^BVSP", unidade: "pts", sobre: "Média das principais ações da B3.", liga: { tipos: ["Ação"], tickers: ["BOVA11", "BOVV11", "BOVB11", "BOVX11", "XBOV11", "PIBB11", "SMAL11", "SMAC11", "DIVO11"] } },
	// O Yahoo tem o IFIX em pontos, mas sem histórico: as variações e o gráfico vêm do XFIX11.
	{ grupo: "Índices", nome: "IFIX", sym: "IFIX.SA", historico: "XFIX11.SA", unidade: "pts", sobre: "Média dos fundos imobiliários. Variações e gráfico pelo ETF XFIX11, que acompanha o índice.", liga: { tipos: ["FII"], tickers: ["XFIX11"] } },
	{ grupo: "Índices", nome: "S&P 500", sym: "^GSPC", unidade: "pts", sobre: "As 500 maiores empresas dos EUA.", liga: { tipos: ["BDR"], tickers: ["IVVB11", "SPXI11", "SPXB11"] } },
	{ grupo: "Índices", nome: "Nasdaq-100", sym: "^NDX", unidade: "pts", sobre: "As maiores empresas de tecnologia dos EUA.", liga: { tickers: ["NASD11", "TECK11"] } },
	{ grupo: "Commodities", nome: "Petróleo Brent", sym: "BZ=F", contrato: contratoBrent, unidade: "barril", sobre: "Referência mundial; mexe com petroleiras e com o preço dos combustíveis.", liga: { tickers: ["PETR3", "PETR4", "PRIO3", "RECV3", "BRAV3", "CSAN3", "UGPA3", "VBBR3"] } },
	{ grupo: "Commodities", nome: "Petróleo WTI", sym: "CL=F", unidade: "barril", sobre: "Petróleo de referência dos EUA.", liga: { tickers: ["PETR3", "PETR4", "PRIO3", "RECV3", "BRAV3"] } },
	{ grupo: "Commodities", nome: "Ouro", sym: "GC=F", unidade: "onça", sobre: "Reserva de valor em crises; o GOLD11 acompanha o ouro em reais.", liga: { tickers: ["GOLD11"] } },
	{ grupo: "Commodities", nome: "Prata", sym: "SI=F", unidade: "onça", sobre: "Metal precioso e industrial.", liga: {} },
	{ grupo: "Commodities", nome: "Cobre", sym: "HG=F", unidade: "libra", sobre: "Termômetro da indústria mundial.", liga: {} },
	// O preço "ao vivo" do Yahoo para o minério vem de outro contrato; o histórico está certo.
	{ grupo: "Commodities", nome: "Minério de ferro", sym: "TIO=F", unidade: "tonelada", pelohistorico: true, sobre: "Principal produto da Vale, que pesa muito no Ibovespa.", liga: { tickers: ["VALE3", "CMIN3", "CSNA3", "GGBR4", "GOAU4", "USIM5"] } },
	{ grupo: "Commodities", nome: "Soja", sym: "ZS=F", unidade: "bushel", sobre: "Maior exportação do agro brasileiro.", liga: { tickers: ["SLCE3", "AGRO3", "TTEN3", "SOJA3"] } },
	{ grupo: "Commodities", nome: "Milho", sym: "ZC=F", unidade: "bushel", sobre: "Grão de exportação e ração animal.", liga: { tickers: ["SLCE3", "AGRO3", "TTEN3"] } },
	{ grupo: "Commodities", nome: "Café", sym: "KC=F", unidade: "libra", sobre: "O Brasil é o maior produtor do mundo.", liga: {} },
	{ grupo: "Commodities", nome: "Açúcar", sym: "SB=F", unidade: "libra", sobre: "Mexe com usinas de açúcar e etanol.", liga: { tickers: ["SMTO3", "RAIZ4", "CSAN3"] } },
	{ grupo: "Commodities", nome: "Gás natural", sym: "NG=F", unidade: "MMBtu", sobre: "Energia e fertilizantes.", liga: {} },
];
const GRUPOS_MERCADO = ["Juros e inflação", "Moedas", "Índices", "Commodities"];

// O BZ=F do Yahoo troca de contrato alguns dias antes do vencimento, e o preço deixa de
// bater com o do Investing e o dos jornais, que seguem o contrato da frente até ele
// vencer. O contrato do mês M vence no fim do segundo mês antes (o de dezembro, no fim
// de outubro; o Investing dá o penúltimo dia útil). Devolve o símbolo desse contrato no
// Yahoo e o dia em que ele passou a ser o da frente.
const LETRAS_MES = "FGHJKMNQUVXZ";
function contratoBrent(dia = hoje()) {
	const vencimento = (ano, mes) => {
		let d = diaDe(Date.UTC(ano, mes, 0));
		for (let uteis = 0; ; d = somarDias(d, -1)) if (diaUtil(d) && ++uteis === 2) return d;
	};
	let ano = +dia.slice(0, 4);
	let mes = +dia.slice(5, 7);
	let anterior = mes === 1 ? vencimento(ano - 1, 12) : vencimento(ano, mes - 1);
	if (dia > vencimento(ano, mes)) {
		anterior = vencimento(ano, mes);
		[ano, mes] = mes === 12 ? [ano + 1, 1] : [ano, mes + 1];
	}
	const [anoContrato, mesContrato] = mes > 10 ? [ano + 1, mes - 10] : [ano, mes + 2];
	const aa = String(anoContrato).slice(2);
	return { sym: `BZ${LETRAS_MES[mesContrato - 1]}${aa}.NYM`, desde: somarDias(anterior, 1), rotulo: `${MESES[mesContrato - 1]}/${aa}` };
}

// Histórico do Brent como o do Investing: o BZ=F até o contrato atual virar o da frente
// e, dali em diante, o próprio contrato.
function emendarContrato(continuo, contrato, desde) {
	if (!contrato?.points?.length) return continuo;
	if (!continuo?.points?.length) return contrato;
	const corte = utc(desde);
	return { ...continuo, points: [...continuo.points.filter((p) => p.time < corte), ...contrato.points.filter((p) => p.time >= corte)] };
}

// Índice sem histórico no Yahoo (o IFIX): o valor vem do índice e o histórico do ETF que
// o acompanha, levado à escala do índice, então as variações são as do ETF. Sem a
// cotação do índice, fica o próprio ETF, em reais.
function indiceComHistorico(ind, qIndice, qEtf, histEtf) {
	if (!(qIndice?.price > 0)) return { ind: { ...ind, unidade: undefined }, q: qEtf, hist: histEtf };
	if (!(qEtf?.price > 0) || !histEtf?.points?.length) return { ind, q: qIndice, hist: null };
	const escala = qIndice.price / qEtf.price;
	return { ind, q: qIndice, hist: { ...histEtf, points: histEtf.points.map((p) => ({ ...p, close: p.close * escala })) } };
}
const numeroPontos = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
const dolar = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" });
const pctTaxa = new Intl.NumberFormat("pt-BR", { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pontosPercentuais = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" });

const ABAS = [
	["carteira", "Carteira"],
	["destaques", "Destaques"],
	["mercado", "Mercado"],
];
let aba = "carteira";
try {
	const guardada = localStorage.getItem("inv-aba");
	aba = ABAS.some(([id]) => id === guardada) ? guardada : "carteira";
} catch {
	aba = "carteira";
}

function barraAbas() {
	return `<div class="inv-abas" role="tablist">${ABAS
		.map(([id, rotulo]) => `<button role="tab" data-aba="${id}" class="${aba === id ? "ativo" : ""}" aria-selected="${aba === id}">${rotulo}</button>`)
		.join("")}</div>`;
}

function ligarAbas() {
	raiz.querySelectorAll("[data-aba]").forEach((b) =>
		b.addEventListener("click", () => {
			if (b.dataset.aba === aba) return;
			aba = b.dataset.aba;
			try {
				localStorage.setItem("inv-aba", aba);
			} catch {
				// Sem acesso ao armazenamento: a aba vale só até fechar a nota.
			}
			raiz.innerHTML = `<div class="inv-root">${barraAbas()}<div class="inv-vazio">Carregando…</div></div>`;
			redesenhar();
		}),
	);
}

// Minigráfico do último ano; o ponto final mostra o valor de hoje.
function minigrafico(valores) {
	if (valores.length < 2) return "";
	const W = 110;
	const H = 30;
	const lo = Math.min(...valores);
	const hi = Math.max(...valores);
	const X = (i) => 2 + (i * (W - 4)) / (valores.length - 1);
	const Y = (v) => (hi - lo < 1e-12 ? H / 2 : H - 3 - ((v - lo) / (hi - lo)) * (H - 6));
	const linha = valores.map((v, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join("");
	const n = valores.length - 1;
	return `<svg class="inv-spark" viewBox="0 0 ${W} ${H}" aria-hidden="true"><path d="${linha}" fill="none" stroke="var(--inv-c1)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${X(n)}" cy="${Y(valores[n])}" r="2.5" fill="var(--inv-c1)"/></svg>`;
}

// Variação desde o fechamento mais próximo de `dias` atrás.
function variacaoDesde(pontos, atual, dias) {
	if (!pontos?.length || !(atual > 0)) return null;
	const corte = Date.now() - dias * 864e5;
	let base = null;
	for (const p of pontos) {
		if (p.time <= corte) base = p.close;
		else break;
	}
	base ??= dias >= 300 ? pontos[0].close : null;
	return base > 0 ? atual / base - 1 : null;
}

const celulaVariacao = (v) =>
	v == null || !Number.isFinite(v) ? `<td class="inv-muted-num">—</td>` : `<td class="${sentido(v)}">${seta(v)}${pctSinal.format(v)}</td>`;

function precoIndicador(ind, q, dolarHoje) {
	if (!q) return "—";
	if (ind.sym.endsWith("BRL=X")) return moeda.format(q.price);
	if (ind.unidade === "pts") return `${numeroPontos.format(q.price)} pts`;
	if (ind.emReais || q.currency === "BRL") return moeda.format(q.price);
	// Grãos, café e açúcar vêm em centavos de dólar (USX).
	const usd = q.currency === "USX" ? q.price / 100 : q.price;
	return `${dolar.format(usd)}${ind.unidade ? `<small>por ${ind.unidade}${dolarHoje ? ` · ≈ ${moeda.format(usd * dolarHoje)}` : ""}</small>` : ""}`;
}

// Taxas do Banco Central: CDI e Selic anualizados a partir da taxa diária; IPCA
// acumulado em 12 meses a partir dos meses. Guarda a taxa de agora, a do dia útil
// anterior, a de um mês e a de um ano atrás.
function taxasBCB(cdi, selic, ipca) {
	const anual = (r) => (1 + r) ** 252 - 1;
	const valorEm = (pontos, dia) => {
		let v = null;
		for (const [d, x] of pontos) {
			if (d <= dia) v = x;
			else break;
		}
		return v ?? pontos[0][1];
	};
	const resumo = (pontos, mensal) => ({
		pontos,
		atual: pontos[pontos.length - 1][1],
		anterior: !mensal && pontos.length > 1 ? pontos[pontos.length - 2][1] : null,
		mes: mensal ? (pontos.length > 1 ? pontos[pontos.length - 2][1] : null) : valorEm(pontos, somarDias(hoje(), -30)),
		antes: valorEm(pontos, somarDias(hoje(), -365)),
		ate: pontos[pontos.length - 1][0],
	});
	const diaria = (lista) => (lista?.length ? resumo(lista.map(([d, r]) => [d, anual(r)]), false) : null);
	let ipca12 = null;
	if (ipca?.length >= 12) {
		ipca12 = { ...resumo(ipca12Pontos(ipca), true), mesTaxa: ipca[ipca.length - 1][1], mesRef: ipca[ipca.length - 1][0] };
	}
	return { cdi: diaria(cdi), selic: diaria(selic), ipca: ipca12 };
}

// IPCA acumulado em 12 meses, um ponto por mês ("AAAA-MM-01").
function ipca12Pontos(ipca) {
	const pontos = [];
	for (let fim = 12; fim <= ipca.length; fim++) {
		pontos.push([`${ipca[fim - 1][0]}-01`, ipca.slice(fim - 12, fim).reduce((f, [, r]) => f * (1 + r), 1) - 1]);
	}
	return pontos;
}

// ---------- gráfico grande de um indicador ----------

const PERIODOS_GRAFICO = [
	{ rotulo: "1M", faixa: "1mo", dias: 30 },
	{ rotulo: "3M", faixa: "3mo", dias: 91 },
	{ rotulo: "6M", faixa: "6mo", dias: 182 },
	{ rotulo: "1A", faixa: "1y", dias: 365 },
	{ rotulo: "5A", faixa: "5y", dias: 1826 },
];
let periodoGrafico = "1A";

function formatadorIndicador(ind, moedaSerie) {
	if (ind.bcb) return (v) => pctTaxa.format(v);
	if (ind.sym.endsWith("BRL=X")) return (v) => moeda.format(v);
	if (ind.unidade === "pts") return (v) => `${numeroPontos.format(v)} pts`;
	if (ind.emReais || moedaSerie === "BRL") return (v) => moeda.format(v);
	if (moedaSerie === "USX") return (v) => dolar.format(v / 100);
	return (v) => dolar.format(v);
}

// Pontos {dia, v} do indicador no período, do Yahoo (pelo Stonks) ou do Banco Central.
async function serieDoIndicador(ind, periodo) {
	const desde = somarDias(hoje(), -periodo.dias);
	if (ind.bcb === "ipca") {
		const lista = await serieBCB(433, `${somarDias(hoje(), -(periodo.dias + 400)).slice(0, 7)}-01`, { insistir: true });
		if (!lista?.length || lista.length < 12) return null;
		const todos = ipca12Pontos(lista).map(([dia, v]) => ({ dia, v }));
		const noPeriodo = todos.filter((p) => p.dia >= desde.slice(0, 7));
		return { pontos: noPeriodo.length >= 2 ? noPeriodo : todos.slice(-2) };
	}
	if (ind.bcb) {
		const lista = await serieBCB(ind.bcb === "cdi" ? 12 : 11, somarDias(desde, -10), { insistir: true });
		if (!lista?.length) return null;
		return { pontos: lista.filter(([d]) => d >= desde).map(([dia, r]) => ({ dia, v: (1 + r) ** 252 - 1 })) };
	}
	if (ind.historico) {
		const [qIndice, qEtf, histEtf] = await Promise.all([
			fonte.getQuote(ind.sym).catch(() => null),
			fonte.getQuote(ind.historico).catch(() => null),
			fonte.getHistory(ind.historico, periodo.faixa).catch(() => null),
		]);
		const comEtf = indiceComHistorico(ind, qIndice, qEtf, histEtf);
		if (!comEtf.hist?.points?.length) return null;
		return { pontos: comEtf.hist.points.map((p) => ({ dia: chaveDia(p.time), v: p.close })), moeda: comEtf.hist.currency, ind: comEtf.ind };
	}
	let hist = await fonte.getHistory(ind.sym, periodo.faixa).catch(() => null);
	const frente = ind.contrato?.();
	if (frente) hist = emendarContrato(hist, await fonte.getHistory(frente.sym, periodo.faixa).catch(() => null), frente.desde);
	if (hist && ind.emReais && hist.currency && hist.currency !== "BRL") {
		const fx = await fonte.getHistory("USDBRL=X", periodo.faixa).catch(() => null);
		hist = historicoEmReais(hist, new Map([["USDBRL=X", fx]]));
	}
	if (!hist?.points?.length) return null;
	return { pontos: hist.points.map((p) => ({ dia: chaveDia(p.time), v: p.close })), moeda: hist.currency };
}

// Linha com área, eixo com o formato do indicador e mira com dica ao passar o mouse.
function graficoSerie(pontos, formatar, largura, ehTaxa, mensal = false) {
	const dataPonto = (dia) => (mensal ? mesAno(dia) : dataLonga(dia));
	const W = Math.max(320, Math.round(largura));
	const H = 260;
	const x0 = 92;
	const x1 = W - 12;
	const y0 = 12;
	const y1 = H - 28;
	const valores = pontos.map((p) => p.v);
	let lo = Math.min(...valores);
	let hi = Math.max(...valores);
	if (hi - lo <= Math.abs(hi) * 1e-6) {
		const folga = Math.abs(hi) * 0.01 || 1;
		lo -= folga;
		hi += folga;
	}
	const ticks = escalaY(lo, hi);
	lo = ticks[0];
	hi = ticks[ticks.length - 1];
	const n = pontos.length;
	const X = (i) => x0 + (i * (x1 - x0)) / (n - 1);
	const Y = (v) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);
	const grade = ticks
		.map(
			(t) =>
				`<line x1="${x0}" x2="${x1}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--background-modifier-border)" stroke-width="1"/>` +
				`<text x="${x0 - 8}" y="${Y(t) + 4}" text-anchor="end">${esc(formatar(t))}</text>`,
		)
		.join("");
	const curto = (Date.parse(pontos[n - 1].dia) - Date.parse(pontos[0].dia)) / 864e5 <= 92;
	const qtdRotulos = Math.min(6, Math.max(2, Math.floor((x1 - x0) / 100)));
	const indices = [...new Set(Array.from({ length: qtdRotulos }, (_, j) => Math.round((j * (n - 1)) / (qtdRotulos - 1))))];
	const eixoX = indices
		.map((i, j) => {
			const ancora = j === 0 ? "start" : j === indices.length - 1 ? "end" : "middle";
			return `<text x="${X(i)}" y="${H - 8}" text-anchor="${ancora}">${curto ? diaMes(pontos[i].dia) : mesAno(pontos[i].dia)}</text>`;
		})
		.join("");
	const linha = pontos.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`).join("");
	const area = `${linha}L${X(n - 1).toFixed(1)},${y1}L${x0},${y1}Z`;
	const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico do indicador">
		${grade}
		<line x1="${x0}" x2="${x1}" y1="${y1}" y2="${y1}" stroke="var(--text-faint)" stroke-width="1"/>
		${eixoX}
		<path d="${area}" fill="var(--inv-c1)" fill-opacity="0.1"/>
		<path d="${linha}" fill="none" stroke="var(--inv-c1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
		<circle cx="${X(n - 1)}" cy="${Y(valores[n - 1])}" r="4" fill="var(--inv-c1)" stroke="var(--background-primary)" stroke-width="2"/>
		<g class="inv-mira" style="display:none">
			<line y1="${y0}" y2="${y1}" stroke="var(--text-faint)" stroke-width="1"/>
			<circle r="4" fill="var(--inv-c1)" stroke="var(--background-primary)" stroke-width="2"/>
		</g>
		<rect class="inv-alvo" x="${x0}" y="0" width="${x1 - x0}" height="${y1}" fill="transparent"/>
	</svg>`;
	const variacaoTexto = (v) => {
		if (ehTaxa) {
			const d = Math.round((v - valores[0]) * 10000) / 100;
			return `${seta(d)}${pontosPercentuais.format(d)} p.p.`;
		}
		const d = v / valores[0] - 1;
		return `<span class="${sentido(d)}">${seta(d)}${pctSinal.format(d)}</span>`;
	};
	const ligar = (el) => {
		const svgEl = el.querySelector("svg");
		const alvo = el.querySelector(".inv-alvo");
		const mira = el.querySelector(".inv-mira");
		const dica = el.querySelector(".inv-dica");
		const mover = (e) => {
			const caixa = svgEl.getBoundingClientRect();
			const escala = W / caixa.width;
			const i = Math.max(0, Math.min(n - 1, Math.round((((e.clientX - caixa.left) * escala - x0) / (x1 - x0)) * (n - 1))));
			const p = pontos[i];
			mira.style.display = "";
			mira.querySelector("line").setAttribute("x1", X(i));
			mira.querySelector("line").setAttribute("x2", X(i));
			mira.querySelector("circle").setAttribute("cx", X(i));
			mira.querySelector("circle").setAttribute("cy", Y(p.v));
			dica.innerHTML = `<div class="inv-rotulo">${dataPonto(p.dia)}</div><b>${esc(formatar(p.v))}</b><br>${variacaoTexto(p.v)} desde o início do período`;
			dica.style.display = "block";
			const px = X(i) / escala;
			const larguraDica = dica.offsetWidth;
			dica.style.left = `${px + 12 + larguraDica > caixa.width ? px - 12 - larguraDica : px + 12}px`;
		};
		alvo.addEventListener("pointermove", mover);
		alvo.addEventListener("pointerdown", mover);
		alvo.addEventListener("pointerleave", () => {
			mira.style.display = "none";
			dica.style.display = "none";
		});
	};
	return { html: `<div class="inv-grafico">${svg}<div class="inv-dica"></div></div>`, ligar, variacaoTexto };
}

async function abrirGraficoIndicador(ind, ativos) {
	const janela = abrirJanela(ind.nome);
	janela.corpo.closest(".modal")?.classList.add("inv-modal-largo");
	const montar = async () => {
		janela.corpo.innerHTML = `<div class="inv-vazio">Carregando…</div>`;
		const periodo = PERIODOS_GRAFICO.find((p) => p.rotulo === periodoGrafico) ?? PERIODOS_GRAFICO[3];
		const dados = await serieDoIndicador(ind, periodo);
		const botoes = `<div class="inv-botoes">${PERIODOS_GRAFICO.map(
			(p) => `<button data-periodo-grafico="${p.rotulo}" class="${p.rotulo === periodo.rotulo ? "ativo" : ""}">${p.rotulo}</button>`,
		).join("")}</div>`;
		const ligados = ativosLigados(ind, ativos);
		let conteudo;
		if (!dados || dados.pontos.length < 2) {
			conteudo = `<div class="inv-vazio">Não consegui buscar o histórico agora${ind.bcb ? " (o Banco Central não respondeu)" : ""}.</div>`;
		} else {
			const formatar = formatadorIndicador(dados.ind ?? ind, dados.moeda);
			const pontos = dados.pontos;
			const ultimo = pontos[pontos.length - 1];
			const minimo = pontos.reduce((a, b) => (b.v < a.v ? b : a));
			const maximo = pontos.reduce((a, b) => (b.v > a.v ? b : a));
			const largura = Math.min(janela.corpo.clientWidth || 640, 900);
			const mensal = ind.bcb === "ipca";
			const quando = (dia) => (mensal ? mesAno(dia) : dataLonga(dia));
			const g = graficoSerie(pontos, formatar, largura, Boolean(ind.bcb), mensal);
			conteudo = `<div class="inv-mini">
					${tile("Último", esc(formatar(ultimo.v)), quando(ultimo.dia))}
					${tile(`Em ${periodo.rotulo}`, g.variacaoTexto(ultimo.v), `desde ${quando(pontos[0].dia)}`)}
					${tile("Mínima", esc(formatar(minimo.v)), quando(minimo.dia))}
					${tile("Máxima", esc(formatar(maximo.v)), quando(maximo.dia))}
				</div>
				<div class="inv-grafico-indicador">${g.html}</div>`;
			janela.ligarGrafico = g.ligar;
			// Veio menos do que o período pedido (o Banco Central às vezes corta a resposta).
			const pedido = somarDias(hoje(), -periodo.dias);
			if (diasCorridos(pedido, pontos[0].dia) > (mensal ? 45 : 20)) {
				conteudo += `<div class="inv-nota">${
					ind.bcb
						? `O Banco Central só mandou dados a partir de ${quando(pontos[0].dia)}. Abra o gráfico de novo daqui a pouco para completar o período.`
						: `O Yahoo Finance só tem dados a partir de ${quando(pontos[0].dia)}.`
				}</div>`;
			}
		}
		janela.corpo.innerHTML = `
			<div class="inv-cab"><span>${esc(ind.sobre)}</span></div>
			${botoes}
			${conteudo}
			${ligadosHtml(ligados)}`;
		const caixa = janela.corpo.querySelector(".inv-grafico-indicador");
		if (caixa && janela.ligarGrafico) janela.ligarGrafico(caixa);
		janela.corpo.querySelectorAll("[data-periodo-grafico]").forEach((b) =>
			b.addEventListener("click", () => {
				periodoGrafico = b.dataset.periodoGrafico;
				montar();
			}),
		);
		const porSimbolo = new Map(ativos.map((a) => [a.sym, a]));
		janela.corpo.querySelectorAll("[data-sym]").forEach((b) =>
			b.addEventListener("click", () => {
				janela.fechar();
				abrirAtivo(porSimbolo.get(b.dataset.sym).arquivo);
			}),
		);
	};
	try {
		await montar();
	} catch (erro) {
		janela.corpo.textContent = `Não consegui montar o gráfico: ${erro?.message ?? erro}`;
		console.error("investimentos", erro);
	}
}

function ativosLigados(ind, ativos) {
	const l = ind.liga ?? {};
	return ativos.filter((a) => {
		const temPosicao = a.classe === "rv" ? a.pos?.qtd > 0 : a.ops.length > 0;
		if (!temPosicao) return false;
		return Boolean(
			l.tickers?.includes(a.nome) || l.tipos?.includes(a.tipo) || (a.classe === "rf" && l.indexadores?.includes(a.indexador)),
		);
	});
}

// Minigráfico que abre o gráfico grande do indicador.
const botaoGrafico = (ind, svg) =>
	svg
		? `<button class="inv-spark-botao" data-grafico="${INDICADORES.indexOf(ind)}" title="Ver o gráfico de ${esc(ind.nome)} maior">${svg}</button>`
		: "";

// Ativos seus ligados ao indicador, embaixo do nome dele; clicar abre o ativo.
function ligadosHtml(ligados) {
	if (!ligados.length) return "";
	return `<div class="inv-ligados">Na sua carteira: ${ligados
		.map((a) => `<button data-sym="${esc(a.sym)}" title="Abrir ${esc(a.nome)}">${esc(a.nome)}</button>`)
		.join("")}</div>`;
}

async function desenharMercado(ativos) {
	const comYahoo = INDICADORES.filter((i) => i.sym);
	const simbolos = [...new Set([...comYahoo.flatMap((i) => (i.contrato ? [i.sym, i.contrato().sym] : i.historico ? [i.sym, i.historico] : [i.sym])), "USDBRL=X"])];
	const inicioBCB = somarDias(hoje(), -400);
	const inicioIPCA = `${somarDias(hoje(), -800).slice(0, 7)}-01`;
	const [cotacoes, historicos, cdi, selic, ipca] = await Promise.all([
		fonte.getQuotes(simbolos),
		Promise.all(simbolos.map((s) => fonte.getHistory(s, "1y").catch(() => null))),
		serieBCB(12, inicioBCB),
		serieBCB(11, inicioBCB),
		serieBCB(433, inicioIPCA),
	]);
	const historicoDe = new Map(simbolos.map((s, i) => [s, historicos[i]]));
	const dolarHoje = cotacoes.get("USDBRL=X")?.price ?? null;
	const taxas = taxasBCB(cdi, selic, ipca);

	const linhaYahoo = (ind) => {
		const comEtf = ind.historico
			? indiceComHistorico(ind, cotacoes.get(ind.sym), cotacoes.get(ind.historico), historicoDe.get(ind.historico))
			: null;
		const frente = ind.contrato?.();
		const qFrente = frente ? cotacoes.get(frente.sym) : null;
		let qOrigem = comEtf ? comEtf.q : (qFrente ?? cotacoes.get(ind.sym.toUpperCase()));
		let hist = comEtf
			? comEtf.hist
			: frente
				? emendarContrato(historicoDe.get(ind.sym), historicoDe.get(frente.sym), frente.desde)
				: historicoDe.get(ind.sym);
		const fechamentos = hist?.points ?? [];
		if (ind.pelohistorico && fechamentos.length > 1) {
			const ultimo = fechamentos[fechamentos.length - 1].close;
			const anterior = fechamentos[fechamentos.length - 2].close;
			qOrigem = { ...qOrigem, price: ultimo, previousClose: anterior, change: ultimo - anterior, currency: hist.currency };
		}
		let q = qOrigem;
		if (ind.emReais && qOrigem?.currency && qOrigem.currency !== "BRL") {
			const cambio = new Map([["USDBRL=X", cotacoes.get("USDBRL=X")]]);
			q = cotacaoEmReais(qOrigem, cambio);
			hist = historicoEmReais(hist, new Map([["USDBRL=X", historicoDe.get("USDBRL=X")]]));
		}
		const pontos = hist?.points ?? [];
		const hojeVar = q && q.previousClose ? q.change / q.previousClose : null;
		const sobre = qFrente ? `${ind.sobre} Contrato de ${frente.rotulo}.` : ind.sobre;
		return `<tr>
			<td><b>${esc(ind.nome)}</b><small>${esc(sobre)}</small>${ligadosHtml(ativosLigados(ind, ativos))}</td>
			<td>${precoIndicador(comEtf?.ind ?? ind, q, dolarHoje)}</td>
			${celulaVariacao(hojeVar)}
			${celulaVariacao(variacaoDesde(pontos, q?.price, 30))}
			${celulaVariacao(variacaoDesde(pontos, q?.price, 365))}
			<td class="inv-spark-celula">${botaoGrafico(ind, minigrafico(pontos.map((p) => p.close)))}</td>
		</tr>`;
	};

	const linhaBCB = (ind) => {
		const t = taxas[ind.bcb];
		const referencia = { cdi: REFERENCIA.CDI, selic: REFERENCIA.Selic, ipca: REFERENCIA.IPCA }[ind.bcb] / 100;
		const valor = t ? t.atual : referencia;
		// Mudança da taxa em pontos percentuais.
		const pp = (de) => {
			if (!t || de == null) return `<td class="inv-muted-num">—</td>`;
			const dif = Math.round((t.atual - de) * 10000) / 100;
			return `<td>${seta(dif)}${pontosPercentuais.format(dif)} p.p.</td>`;
		};
		const detalhe = t
			? ind.bcb === "ipca"
				? `último mês (${mesAno(`${t.mesRef}-01`)}): ${pctSinal.format(t.mesTaxa)}`
				: `ao ano, até ${dataLonga(t.ate)}`
			: "referência da nota (Banco Central não respondeu)";
		const ultimoAno = t ? t.pontos.filter(([d]) => d >= somarDias(hoje(), ind.bcb === "ipca" ? -395 : -365)).map(([, v]) => v) : [];
		return `<tr>
			<td><b>${esc(ind.nome)}</b><small>${esc(ind.sobre)}</small>${ligadosHtml(ativosLigados(ind, ativos))}</td>
			<td>${pctTaxa.format(valor)}<small>${esc(detalhe)}</small></td>
			${ind.bcb === "ipca" ? `<td class="inv-muted-num" title="O IPCA é divulgado uma vez por mês">mensal</td>` : pp(t?.anterior)}
			${pp(t?.mes)}
			${pp(t?.antes)}
			<td class="inv-spark-celula">${t ? botaoGrafico(ind, minigrafico(ultimoAno)) : ""}</td>
		</tr>`;
	};

	const atualizado = fonte.lastUpdated();
	const tabelas = GRUPOS_MERCADO.map((grupo) => {
		const linhas = INDICADORES.filter((i) => i.grupo === grupo)
			.map((ind) => (ind.bcb ? linhaBCB(ind) : linhaYahoo(ind)))
			.join("");
		return `<div>
			<div class="inv-subtitulo">${grupo}</div>
			<div class="inv-tabela-wrap"><table class="inv-tabela inv-mercado">
				<thead><tr><th>Indicador</th><th>${grupo === "Juros e inflação" ? "Taxa" : "Preço"}</th><th>Hoje</th><th>1 mês</th><th>12 meses</th><th>Último ano</th></tr></thead>
				<tbody>${linhas}</tbody>
			</table></div>
		</div>`;
	}).join("");

	raiz.innerHTML = `<div class="inv-root">
		${barraAbas()}
		${
			api
				? `<div class="inv-status"><span>${atualizado ? `Cotações de ${new Date(atualizado).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })} · ` : ""}commodities em dólar (com o valor aproximado em reais), juros do Banco Central</span><button data-acao="atualizar">Atualizar agora</button></div>`
				: `<div class="inv-avisos info"><div>As cotações vêm do plugin <b>Stonks</b>. Instale e ative em Configurações → Plugins da comunidade → Procurar → <i>Stonks</i>.</div></div>`
		}
		${tabelas}
		<div class="inv-nota">Clique num minigráfico para ver o gráfico maior. "Na sua carteira" mostra os seus ativos que costumam andar junto com cada indicador; clique para abrir. É uma relação geral, não uma previsão. Nos juros, as variações são quanto a taxa subiu ou caiu, em pontos percentuais.</div>
	</div>`;

	ligarAbas();
	const porSimbolo = new Map(ativos.map((a) => [a.sym, a]));
	raiz.querySelectorAll("[data-sym]").forEach((el) => el.addEventListener("click", () => abrirAtivo(porSimbolo.get(el.dataset.sym).arquivo)));
	raiz.querySelectorAll("[data-grafico]").forEach((b) =>
		b.addEventListener("click", () => abrirGraficoIndicador(INDICADORES[Number(b.dataset.grafico)], ativos)),
	);
	const botaoAtualizar = raiz.querySelector('[data-acao="atualizar"]');
	botaoAtualizar?.addEventListener("click", async () => {
		botaoAtualizar.disabled = true;
		botaoAtualizar.textContent = "Atualizando…";
		await fonte.refresh().catch(() => {});
		await redesenhar();
	});
}

// ---------- montagem do painel ----------

let serieCompleta = [];

function desenharEvolucao() {
	const caixa = raiz.querySelector(".inv-evolucao");
	if (!caixa) return;
	const filtro = PERIODOS.find((p) => p.rotulo === periodo);
	let serie = serieCompleta;
	if (filtro?.dias) {
		const corte = chaveDia(Date.now() - filtro.dias * 864e5);
		serie = serieCompleta.filter((p) => p.dia >= corte);
	}
	const g = graficoEvolucao(serie, caixa.clientWidth || raiz.clientWidth || 640);
	caixa.innerHTML = g.html;
	g.ligar?.(caixa);
	raiz.querySelectorAll("[data-periodo]").forEach((b) => b.classList.toggle("ativo", b.dataset.periodo === periodo));
}

async function desenhar() {
	aplicarEstilo();
	const notaArquivo = notaPainel?.path ? obs.vault.getAbstractFileByPath(notaPainel.path) : null;
	lerConfiguracao(notaArquivo ? await obs.vault.read(notaArquivo) : "");
	const { ativos, avisos } = await lerAtivos();
	ultimosAtivos = ativos;
	if (aba === "mercado") return desenharMercado(ativos);
	const dia = hoje();
	const rv = ativos.filter((a) => a.classe === "rv");
	const rfTodos = ativos.filter((a) => a.classe === "rf");
	const opsRV = rv.flatMap((a) => a.ops).sort(porData);
	const abertos = rv.filter((a) => a.pos.qtd > 0);
	const vendidos = rv.filter((a) => a.ops.length && a.pos.qtd <= 0);
	const rvSemOps = rv.filter((a) => !a.ops.length);
	const rfComOps = rfTodos.filter((a) => a.ops.length);
	const rfSemOps = rfTodos.filter((a) => !a.ops.length);

	// Renda variável: cotações e históricos (o que vier em outra moeda é convertido).
	const faixa = opsRV.length ? faixaHistorico(opsRV[0].data) : "1mo";
	const comProventos = rv.filter((a) => a.ops.length && a.tipo !== "Cripto");
	const [cotacoesOrigem, historicosOrigem, indices, respostasYahoo, respostasB3, taxasTD] = await Promise.all([
		fonte.getQuotes(abertos.map((a) => a.sym)),
		Promise.all(rv.filter((a) => a.ops.length).map((a) => fonte.getHistory(a.sym, faixa).catch(() => null))),
		rfComOps.length ? carregarIndices(rfComOps) : null,
		Promise.all(comProventos.map((a) => proventosYahoo(a.sym, a.ops[0].data))),
		Promise.all(comProventos.map((a) => proventosB3(a.nome, a.tipo))),
		rfComOps.some((a) => TIPOS_MERCADO.has(a.tipo)) ? taxasTesouro() : null,
	]);
	const proventos = comProventos.flatMap((a, i) => proventosDoAtivo(a, respostasYahoo[i], respostasB3[i]));
	const semProventos = comProventos.filter((_, i) => !respostasYahoo[i] && !respostasB3[i]?.length);
	if (semProventos.length) {
		avisos.push(
			`Não consegui buscar os proventos de ${listaNomes(semProventos.map((a) => a.nome))} na B3 nem no Yahoo Finance${
				comoBaixar() === "fetch"
					? " (neste aparelho o Obsidian não deixa buscar fora; no computador funciona)"
					: ` (${motivoFalhaProventos || "sem resposta"}); tento de novo em alguns minutos`
			}.`,
		);
	}
	const proventosPorSym = new Map();
	const aReceberPorSym = new Map();
	for (const p of proventos) {
		const mapa = recebido(p) ? proventosPorSym : aReceberPorSym;
		mapa.set(p.sym, (mapa.get(p.sym) ?? 0) + p.total);
	}
	const moedasEstrangeiras = [
		...new Set([...cotacoesOrigem.values(), ...historicosOrigem].map((x) => x?.currency).filter((m) => m && m !== "BRL")),
	];
	const simbolosCambio = moedasEstrangeiras.map(simboloCambio);
	const [cambiosBrutos, historicosCambioLista, ultimoNegocio] = await Promise.all([
		simbolosCambio.length ? fonte.getQuotes(simbolosCambio) : new Map(),
		Promise.all(simbolosCambio.map((s) => fonte.getHistory(s, faixa).catch(() => null))),
		ultimosNegocios([...cotacoesOrigem.keys(), ...simbolosCambio]),
	]);
	const historicosCambio = new Map(simbolosCambio.map((s, i) => [s, historicosCambioLista[i]]));
	for (const m of moedasEstrangeiras) {
		if (!cambiosBrutos.get(simboloCambio(m))) avisos.push(`Sem cotação de ${m} para reais; os ativos nessa moeda ficaram sem preço.`);
	}
	// O que não negociou hoje fica com variação zero; a do último pregão vai para a dica.
	const semNegocioHoje = new Map();
	const doDia = (s, q) => {
		if (!q || negociouHoje(s, ultimoNegocio.get(s))) return q;
		semNegocioHoje.set(s, { dia: ultimoNegocio.get(s), pct: q.previousClose ? q.change / q.previousClose : 0 });
		return { ...q, previousClose: q.price, change: 0, changePct: 0 };
	};
	const cambios = new Map([...cambiosBrutos].map(([s, q]) => [s, doDia(s, q)]));
	const cotacoes = new Map([...cotacoesOrigem].map(([s, q]) => [s, cotacaoEmReais(doDia(s, q), cambios)]).filter(([, q]) => q));
	const historicos = historicosOrigem.map((h) => historicoEmReais(h, historicosCambio));

	const posicoes = abertos.map((a) => {
		const q = cotacoes.get(a.sym);
		const preco = q?.price ?? null;
		const valor = preco != null ? a.pos.qtd * preco : null;
		if (preco == null && api) avisos.push(`Sem cotação para ${a.nome} (${a.sym}). Confira o código; usei o valor investido no lugar.`);
		return {
			...a,
			qtd: a.pos.qtd,
			custo: a.pos.custo,
			medio: a.pos.custo / a.pos.qtd,
			preco,
			valor,
			resultado: valor != null ? valor - a.pos.custo : 0,
			resultadoPct: valor != null && a.pos.custo ? (valor - a.pos.custo) / a.pos.custo : NaN,
			dia: q ? a.pos.qtd * q.change : 0,
			diaPct: q && q.previousClose ? q.change / q.previousClose : 0,
			semNegocio: q ? (semNegocioHoje.get(a.sym) ?? null) : null,
			ext: q?.origem ? decomporMoeda(a, q, semNegocioHoje) : null,
			proventos: proventosPorSym.get(a.sym) ?? 0,
			aReceber: aReceberPorSym.get(a.sym) ?? 0,
		};
	});

	// IR se vendesse tudo hoje: alíquota sobre o lucro de cada ativo, com a isenção
	// mensal quando o que já foi vendido no mês mais o total do tipo cabem nela.
	const totalPorTipo = {};
	for (const p of posicoes) totalPorTipo[p.tipo] = (totalPorTipo[p.tipo] ?? 0) + (p.valor ?? p.custo);
	for (const p of posicoes) {
		const limite = REGRAS[p.tipo]?.isencao;
		p.isento = Boolean(limite > 0 && totalPorTipo[p.tipo] + vendasDoMes(rv, p.tipo) <= limite);
		p.irEstimado = p.valor != null && !p.isento && p.resultado > 0 ? (p.resultado * p.ir) / 100 : 0;
	}

	// Renda fixa: valor na curva de cada título.
	const fatores = new Map();
	for (const a of rfComOps) {
		fatores.set(a.sym, indices.fator(a));
		a.situacao = situacaoRF(a, fatores.get(a.sym), dia, avisos);
		// Tesouro Prefixado e IPCA+: quanto entra se vender hoje (preço de mercado).
		a.mercado = mercadoRF(a, fatores.get(a.sym), taxasTD, dia);
		a.rendeHoje = a.situacao.valor > 0.005 ? rendimentoDoDia(a, fatores.get(a.sym), dia) : 0;
	}
	const rfAbertosTodos = rfComOps.filter((a) => a.situacao.valor > 0.005);
	const semMercado = rfAbertosTodos.filter((a) => TIPOS_MERCADO.has(a.tipo) && !a.mercado);
	if (semMercado.length && !taxasTD) {
		avisos.push(`Não consegui buscar as taxas do Tesouro Direto (${motivoFalhaTesouro || "sem resposta"}); a coluna "Se vender hoje" ficou vazia.`);
	} else {
		for (const a of semMercado) {
			avisos.push(
				a.vencimento
					? `${a.nome}: não achei a taxa de mercado de ${a.tipo} com vencimento em ${dataLonga(a.vencimento)}.`
					: `${a.nome}: informe o vencimento para calcular o valor se vender hoje.`,
			);
		}
	}
	const valorCarteira =
		posicoes.reduce((s, p) => s + (p.valor ?? p.custo), 0) + rfAbertosTodos.reduce((s, a) => s + a.situacao.valor, 0);

	// Categorias da carteira inteira, com uma cor fixa por tipo.
	const categorias = resumirCategorias(rv, posicoes, rfComOps, proventos);
	CORES_TIPO = new Map(
		categorias
			.filter((c) => c.valor > 0)
			.slice(0, 8)
			.map((c, i) => [c.nome, corDe(i + 1)]),
	);
	// Cada ativo com posição ganha um tom da cor do seu tipo, do maior para o menor.
	const valorDoAtivo = new Map([
		...posicoes.map((p) => [p.sym, p.valor ?? p.custo]),
		...rfAbertosTodos.map((a) => [a.sym, a.situacao.valor]),
	]);
	CORES_ATIVO = new Map(ativos.map((a) => [a.sym, CORES_TIPO.get(a.tipo) ?? corDe(null)]));
	for (const tipo of CORES_TIPO.keys()) {
		const doTipo = ativos
			.filter((a) => a.tipo === tipo && valorDoAtivo.get(a.sym) > 0)
			.sort((a, b) => valorDoAtivo.get(b.sym) - valorDoAtivo.get(a.sym));
		doTipo.forEach((a, i) => CORES_ATIVO.set(a.sym, tomDaCategoria(CORES_TIPO.get(tipo), i, doTipo.length)));
	}
	// Botão por classe só faz sentido quando a carteira tem mais de uma classe.
	const classeDaCategoria = (c) => classeDe({ tipo: c.nome, classe: TIPOS_RF[c.nome] ? "rf" : "rv" });
	const classesDaCarteira = CLASSES.filter((c) => categorias.some((k) => classeDaCategoria(k) === c));
	const classesPresentes =
		classesDaCarteira.length > 1 ? classesDaCarteira.filter((c) => categorias.filter((k) => classeDaCategoria(k) === c).length > 1) : [];
	const filtrosValidos = ["tudo", ...classesPresentes.map((c) => `classe:${c}`), ...categorias.map((c) => `tipo:${c.nome}`)];
	if (!filtrosValidos.includes(filtro)) filtro = "tudo";
	const isolado = filtro !== "tudo";
	const nomeSelecao = isolado ? nomeDoFiltro(filtro) : "";

	// Daqui em diante tudo vale só para a seleção.
	const rvSel = rv.filter((a) => passaNoFiltro(a));
	const posSel = posicoes.filter((a) => passaNoFiltro(a));
	const rfSel = rfComOps.filter((a) => passaNoFiltro(a));
	const rfAbertos = rfSel.filter((a) => a.situacao.valor > 0.005);
	const rfResgatados = rfSel.filter((a) => a.situacao.valor <= 0.005);
	const vendidosSel = vendidos.filter((a) => passaNoFiltro(a));
	const rvSemOpsSel = rvSemOps.filter((a) => passaNoFiltro(a));
	const rfSemOpsSel = rfSemOps.filter((a) => passaNoFiltro(a));
	const opsSel = rvSel.flatMap((a) => a.ops).sort(porData);
	const provSel = proventos.filter((p) => passaNoFiltro(p));
	const provTotal = somaProventos(provSel);
	const prov12 = somaProventos(provSel, umAnoAtras());
	const textoProv12 = Math.abs(provTotal - prov12) > 0.005 ? `${moeda.format(prov12)} nos últimos 12 meses` : "desde a primeira compra";
	const aReceberSel = somaAReceber(provSel);
	const proximoSel = proximoPagamento(provSel);
	const tileAReceber =
		aReceberSel > 0.005
			? tile("A receber", moeda.format(aReceberSel), proximoSel ? `próximo: ${esc(proximoSel.nome)} em ${dataLonga(proximoSel.pagamento)}` : "sem data de pagamento ainda")
			: "";

	const valorRV = posSel.reduce((s, p) => s + (p.valor ?? p.custo), 0);
	const custoRV = posSel.reduce((s, p) => s + p.custo, 0);
	const valorRF = rfAbertos.reduce((s, a) => s + a.situacao.valor, 0);
	const aplicadoRF = rfAbertos.reduce((s, a) => s + a.situacao.aplicado, 0);
	const valorTotal = valorRV + valorRF;
	const custoTotal = custoRV + aplicadoRF;
	const resultado = valorTotal - custoTotal;
	// Hoje: variação da renda variável mais o que a renda fixa rende no dia.
	const diaRV = posSel.reduce((s, p) => s + p.dia, 0);
	const diaTotal = diaRV + rfAbertos.reduce((s, a) => s + a.rendeHoje, 0);
	const temDia = posSel.some((p) => p.preco != null) || rfAbertos.length > 0;
	const daBolsa = posSel.filter((p) => p.preco != null && !negociaTodoDia(p.sym));
	const bolsaFechada = daBolsa.length > 0 && daBolsa.every((p) => p.semNegocio);
	const realizado = rvSel.reduce((s, a) => s + a.pos.realizado, 0) + rfSel.reduce((s, a) => s + a.situacao.realizado, 0);
	const irTotal = posSel.reduce((s, p) => s + p.irEstimado, 0) + rfAbertos.reduce((s, a) => s + a.situacao.imposto, 0);

	// Evolução: dias de pregão da renda variável e dias úteis da renda fixa, desde a
	// primeira operação da seleção.
	const inicio = [opsSel[0]?.data, ...rfSel.map((a) => a.ops[0]?.data)].filter(Boolean).sort()[0];
	let dias = [];
	if (inicio) {
		const conjunto = new Set(indices ? indices.calendario.filter((d) => d >= inicio && d < dia) : []);
		for (const h of historicos) for (const p of h?.points ?? []) conjunto.add(chaveDia(p.time));
		dias = [...conjunto].filter((d) => d >= inicio && d < dia).sort();
		dias.push(dia);
	}
	const pontosRV = serieRV(opsSel, historicos, dias);
	const pontosRF = serieRF(rfSel, fatores, dias);
	serieCompleta = dias.map((d, i) => ({
		dia: d,
		valor: pontosRV[i].valor + pontosRF[i].valor,
		investido: pontosRV[i].investido + pontosRF[i].investido,
	}));
	if (serieCompleta.length) {
		serieCompleta[serieCompleta.length - 1] = { dia, valor: valorTotal, investido: custoTotal };
	}

	const atualizado = fonte.lastUpdated();
	const intervalo = stonks?.settings?.refreshIntervalSeconds;
	const status = [
		atualizado ? `Cotações de ${new Date(atualizado).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}` : "",
		...moedasEstrangeiras
			.filter((m) => cambios.get(simboloCambio(m)))
			.map((m) => `${m === "USD" ? "dólar" : m} a ${precoUnit(cambios.get(simboloCambio(m)).price)}`),
		intervalo > 0
			? `atualiza sozinho a cada ${intervalo >= 60 ? `${Math.round(intervalo / 60)} min` : `${intervalo} s`}`
			: intervalo === 0
				? "atualização automática desligada nas opções do Stonks"
				: "",
	]
		.filter(Boolean)
		.join(" · ");

	const periodosVisiveis = inicio ? PERIODOS.filter((p) => !p.dias || Date.parse(inicio) < Date.now() - p.dias * 864e5) : [];
	if (!periodosVisiveis.some((p) => p.rotulo === periodo)) periodo = "Tudo";
	const exemplos = ativos.filter((a) => a.exemplo);

	// Itens para resultado e distribuição, de renda variável e fixa juntos.
	const itens = [
		...posSel.map((p) => ({
			nome: p.nome,
			sym: p.sym,
			tipo: p.tipo,
			classeNome: classeDe(p),
			valor: p.valor ?? p.custo,
			custo: p.custo,
			resultado: p.resultado,
			resultadoPct: p.resultadoPct,
			temPreco: p.valor != null,
		})),
		...rfAbertos.map((a) => ({
			nome: a.nome,
			sym: a.sym,
			tipo: a.tipo,
			classeNome: classeDe(a),
			valor: a.situacao.valor,
			custo: a.situacao.aplicado,
			resultado: a.situacao.rendimento,
			resultadoPct: a.situacao.aplicado ? a.situacao.rendimento / a.situacao.aplicado : 0,
			temPreco: true,
		})),
	];
	const temPreco = itens.some((i) => i.temPreco);
	const modosDistribuicao = !isolado ? ["ativo", "tipo", "classe"] : filtro.startsWith("classe:") ? ["ativo", "tipo"] : ["ativo"];
	if (!modosDistribuicao.includes(distribuirPor)) distribuirPor = "ativo";
	const ROTULOS_DISTRIBUICAO = { ativo: "Por ativo", tipo: "Por tipo", classe: "Por classe" };

	const doQue = isolado ? ` · ${esc(nomeSelecao)}` : "";
	const resumo = temPreco
		? `${tile(`Valor atual${doQue}`, moeda.format(valorTotal), temDia ? deltaTexto(diaTotal, valorTotal - diaRV ? diaTotal / (valorTotal - diaRV) : NaN, ` hoje${bolsaFechada ? " · bolsa fechada" : ""}`) : "", "hero")}
			<div class="inv-tiles">
				${tile("Investido", moeda.format(custoTotal))}
				${tile("Resultado", valorColorido(resultado), custoTotal ? `<span class="${sentido(resultado)}">${pctSinal.format(resultado / custoTotal)}</span> sobre o investido` : "")}
				${realizado ? tile("Lucro nas vendas", valorColorido(realizado), "em vendas e resgates") : ""}
				${provTotal > 0.005 ? tile("Proventos recebidos", moeda.format(provTotal), textoProv12) : ""}
				${tileAReceber}
				${
					provTotal > 0.005 || realizado
						? tile(
								"Retorno total",
								valorColorido(resultado + realizado + provTotal),
								`${custoTotal ? `<span class="${sentido(resultado + realizado + provTotal)}">${pctSinal.format((resultado + realizado + provTotal) / custoTotal)}</span> sobre o investido; ` : ""}valorização + vendas + proventos recebidos`,
							)
						: ""
				}
				${tile(isolado ? "IR se vender tudo isso hoje" : "IR se vender tudo hoje", `≈ ${moeda.format(irTotal)}`, "estimativa, sem descontar prejuízos")}
				${isolado && valorCarteira ? tile("Peso na carteira", pctPeso.format(valorTotal / valorCarteira), `de ${moeda.format(valorCarteira)}`) : ""}
			</div>`
		: `${tile(`Investido${doQue}`, moeda.format(custoTotal), "sem cotações, o resultado aparece quando os preços chegarem", "hero")}
			${
				realizado || provTotal > 0.005 || tileAReceber
					? `<div class="inv-tiles">${realizado ? tile("Lucro nas vendas", valorColorido(realizado), "em vendas e resgates") : ""}${
							provTotal > 0.005 ? tile("Proventos recebidos", moeda.format(provTotal), textoProv12) : ""
						}${tileAReceber}</div>`
					: ""
			}`;

	const fatos = fatosDaSelecao({ rvSel, rfSel: rfAbertos, itensSel: itens, isolado, provSel, investidoSel: custoTotal, inicioSel: inicio });

	// Proventos por mês: últimos 12 meses (ou desde o primeiro) e os próximos meses com
	// pagamento já marcado, até 6 meses à frente.
	const mesAtual = dia.slice(0, 7);
	const primeiroMesProvento = provSel.length ? provSel.reduce((a, b) => (b.data < a.data ? b : a)).data.slice(0, 7) : mesAtual;
	const inicio12 = somarDias(`${mesAtual}-01`, -334).slice(0, 7);
	const limiteFuturo = somarDias(`${mesAtual}-01`, 6 * 31).slice(0, 7);
	const ultimoMesFuturo = provSel
		.filter((p) => !recebido(p) && p.pagamento)
		.map((p) => p.pagamento.slice(0, 7))
		.filter((m) => m <= limiteFuturo)
		.sort()
		.pop();
	const temMaisDe12 = primeiroMesProvento < inicio12;
	if (!temMaisDe12) periodoProventos = "12M";
	const mesesProventos = mesesEntre(
		periodoProventos === "Tudo" ? primeiroMesProvento : [inicio12, primeiroMesProvento].sort().pop(),
		[mesAtual, ultimoMesFuturo ?? mesAtual].sort().pop(),
	);
	const categoriasVisiveis = filtro.startsWith("tipo:") ? [] : categorias.filter((c) => passaNoFiltro({ tipo: c.nome, classe: TIPOS_RF[c.nome] ? "rf" : "rv" }));

	const botaoFiltro = (f, rotulo) => `<button data-filtro="${esc(f)}" class="${f === filtro ? "ativo" : ""}">${esc(rotulo)}</button>`;
	// Na aba Destaques só entram as categorias de renda variável.
	const naAbaDestaques = aba === "destaques";
	const catsFiltro = naAbaDestaques ? categorias.filter((c) => !TIPOS_RF[c.nome]) : categorias;
	const classesFiltro = naAbaDestaques ? classesPresentes.filter((c) => c !== "Renda fixa") : classesPresentes;
	const barraFiltros =
		catsFiltro.length > 1
			? `<div class="inv-filtros"><span>Ver</span><div class="inv-botoes">
				${botaoFiltro("tudo", "Tudo")}
				${classesFiltro.map((c) => botaoFiltro(`classe:${c}`, c)).join("")}
				${classesFiltro.length ? `<span class="inv-sep"></span>` : ""}
				${catsFiltro.map((c) => botaoFiltro(`tipo:${c.nome}`, c.nome)).join("")}
			</div></div>`
			: "";

	const chips = (lista, rotulo, valorDe) =>
		lista.length
			? `<div class="inv-chips">${rotulo}: ${lista
					.map((a) => `<button data-sym="${esc(a.sym)}">${esc(a.nome)} · ${moedaSinal.format(valorDe(a))}</button>`)
					.join("")}</div>`
			: "";
	const temRV = rvSel.length > 0;
	const temRF = rfSel.length + rfSemOpsSel.length > 0;

	const linhaStatus = rv.length
		? api
			? `<div class="inv-status"><span>${status}</span><button data-acao="atualizar">Atualizar agora</button></div>`
			: `<div class="inv-avisos info"><div>As cotações de renda variável vêm do plugin <b>Stonks</b>. Instale e ative em Configurações → Plugins da comunidade → Procurar → <i>Stonks</i>. Até lá o painel mostra só o que você investiu nesses ativos.</div></div>`
		: "";

	// Aba Destaques: só renda variável (a renda fixa sobe devagar e não tem notícia).
	const rvComOpsSel = rvSel.filter((a) => a.ops.length);
	let destaques = null;
	if (naAbaDestaques && api && rvComOpsSel.length) {
		const periodoD = PERIODOS_DESTAQUE.find((p) => p.rotulo === periodoDestaque) ?? PERIODOS_DESTAQUE[1];
		const [diarios, contexto] = await Promise.all([
			periodoD.dias === 1 || FAIXAS_DIARIAS.has(faixa) ? historicos : historicosDiariosRV(rv.filter((a) => a.ops.length), simbolosCambio),
			contextoDoMercado(periodoD, dia),
		]);
		const fechamentos = new Map(diarios.filter(Boolean).map((h) => [h.ticker, h.points.map((p) => [chaveDia(p.time), p.close])]));
		const movimentos = movimentosDoPeriodo(rvComOpsSel, new Map(posSel.map((p) => [p.sym, p])), fechamentos, periodoD, dia);
		destaques = {
			periodo: periodoD,
			...secaoDestaques(movimentos, periodoD, contexto, isolado ? `O que mais mexeu · ${esc(nomeSelecao)}` : "O que mais mexeu na carteira"),
		};
	}
	const abaDestaques = `${linhaStatus}${
		destaques
			? destaques.html
			: api
				? `<div class="inv-vazio">A aba Destaques mostra só renda variável (ações, FIIs, ETFs, BDRs e cripto) e não há nenhum ${isolado ? "nesta seleção" : "na carteira"}.</div>`
				: ""
	}`;

	raiz.innerHTML = `<div class="inv-root">
		${barraAbas()}
		${barraFiltros}
		${
			naAbaDestaques
				? abaDestaques
				: `
		${itens.length || realizado ? `<div class="inv-resumo">${resumo}</div>` : ""}
		${fatos.length ? `<div class="inv-fatos">${fatos.map(([k, v]) => `<span>${esc(k)}</span><span>${esc(v)}</span>`).join("")}</div>` : ""}
		${linhaStatus}
		${
			exemplos.length
				? `<div class="inv-avisos info"><div class="inv-linha-acao"><span>${esc(listaNomes(exemplos.map((a) => a.nome)))} ${exemplos.length > 1 ? "são exemplos" : "é exemplo"}. Apague quando cadastrar os seus.</span><button data-acao="apagar-exemplos">Apagar exemplos</button></div></div>`
				: ""
		}
		${avisos.length ? `<div class="inv-avisos">${avisos.map((a) => `<div>⚠️ ${esc(a)}</div>`).join("")}</div>` : ""}
		${
			categoriasVisiveis.length > 1
				? `<div><div class="inv-titulo">Por categoria</div>${tabelaCategorias(categoriasVisiveis, valorCarteira)}
					<div class="inv-nota">Clique numa categoria para ver só ela.</div></div>`
				: ""
		}
		<div>
			<div class="inv-titulo">${isolado ? `Ativos · ${esc(nomeSelecao)}` : "Ativos"} <button class="mod-cta" data-acao="novo">+ Novo ativo</button></div>
			${
				ativos.length
					? `${
							temRV
								? `${temRF ? `<div class="inv-subtitulo">Renda variável</div>` : ""}${tabelaRV(posSel, rvSemOpsSel, valorCarteira)}${chips(vendidosSel, "Vendidos", (a) => a.pos.realizado)}`
								: ""
						}
						${
							temRF
								? `${temRV ? `<div class="inv-subtitulo">Renda fixa</div>` : ""}${tabelaRF(rfAbertos, rfSemOpsSel, valorCarteira)}
									<div class="inv-nota">Valores na curva, pela taxa contratada. ${indices ? esc(indices.descricao) : ""} Tesouro Prefixado e IPCA+ vendidos antes do vencimento valem o preço de mercado: veja "Se vender hoje" (taxas de venda do Tesouro Transparente).</div>
									${chips(rfResgatados, "Resgatados", (a) => a.situacao.realizado)}`
								: ""
						}
						${temRV || temRF ? `<div class="inv-nota">Clique num ativo para ver as operações e lançar novas.</div>` : `<div class="inv-vazio">Nada nesta categoria.</div>`}`
					: `<div class="inv-vazio">Nenhum ativo ainda. Use <b>+ Novo ativo</b> para cadastrar o primeiro.</div>`
			}
		</div>
		${
			serieCompleta.length >= 2
				? `<div>
			<div class="inv-titulo">${isolado ? `Evolução · ${esc(nomeSelecao)}` : "Evolução da carteira"}
				<div class="inv-botoes">${periodosVisiveis.map((p) => `<button data-periodo="${p.rotulo}">${p.rotulo}</button>`).join("")}</div>
			</div>
			<div class="inv-evolucao"></div>
		</div>`
				: ""
		}
		${itens.some((i) => i.temPreco) ? `<div><div class="inv-titulo">Resultado por ativo</div>${barrasResultado(itens.filter((i) => i.temPreco))}</div>` : ""}
		${
			provSel.length
				? `<div>
			<div class="inv-titulo">${isolado ? `Proventos · ${esc(nomeSelecao)}` : "Proventos"}
				${temMaisDe12 ? `<div class="inv-botoes">${["12M", "Tudo"].map((p) => `<button data-periodo-proventos="${p}" class="${p === periodoProventos ? "ativo" : ""}">${p}</button>`).join("")}</div>` : ""}
			</div>
			<div class="inv-proventos"></div>
			${
				aReceberSel > 0.005
					? `<div class="inv-subtitulo">A receber</div>${tabelaProventos(provSel, { futuros: true })}
						${provSel.some((p) => p.situacao === "previsto") ? `<div class="inv-nota">"Previsto" é provento anunciado cuja data com ainda não chegou: entra se você mantiver as cotas até lá.</div>` : ""}`
					: ""
			}
			${provSel.some(recebido) ? `<div class="inv-subtitulo">Últimos recebidos</div>${tabelaProventos(provSel, { limite: 8 })}` : ""}
			<div class="inv-nota">Proventos anunciados na B3 (data com, data de pagamento e tipo, cerca de um ano para trás e o que já está marcado para frente); antes disso, do Yahoo Finance. Conta as cotas que você tinha no fim da data com. O JCP aparece como a B3 informa; sobre ele há 15% de IR retido na fonte. A lista completa de cada ativo fica na janela dele.</div>
		</div>`
				: ""
		}
		${
			itens.length
				? `<div><div class="inv-titulo">${isolado ? `Distribuição · ${esc(nomeSelecao)}` : "Distribuição"}
				${modosDistribuicao.length > 1 ? `<div class="inv-botoes">${modosDistribuicao.map((m) => `<button data-distribuir="${m}">${ROTULOS_DISTRIBUICAO[m]}</button>`).join("")}</div>` : ""}
			</div><div class="inv-distribuicao">${pizza(itens)}</div></div>`
				: ""
		}`
		}
	</div>`;

	ligarAbas();
	raiz.querySelectorAll("[data-filtro]").forEach((el) =>
		el.addEventListener("click", () => {
			filtro = el.dataset.filtro;
			try {
				localStorage.setItem("inv-filtro", filtro);
			} catch {
				// Sem acesso ao armazenamento: o filtro vale só até fechar a nota.
			}
			redesenhar();
		}),
	);

	desenharEvolucao();
	const caixaProventos = raiz.querySelector(".inv-proventos");
	if (caixaProventos) {
		const g = graficoProventos(provSel, mesesProventos, caixaProventos.clientWidth || raiz.clientWidth || 640);
		caixaProventos.innerHTML = g.html;
		g.ligar(caixaProventos);
	}
	raiz.querySelectorAll("[data-periodo-proventos]").forEach((b) =>
		b.addEventListener("click", () => {
			periodoProventos = b.dataset.periodoProventos;
			redesenhar();
		}),
	);
	raiz.querySelectorAll("[data-periodo-destaque]").forEach((b) =>
		b.addEventListener("click", () => {
			periodoDestaque = b.dataset.periodoDestaque;
			try {
				localStorage.setItem("inv-destaques", periodoDestaque);
			} catch {
				// Sem acesso ao armazenamento: o período vale só até fechar a nota.
			}
			redesenhar();
		}),
	);
	if (destaques) preencherNoticias(destaques.destaques, destaques.periodo);
	const caixaPizza = raiz.querySelector(".inv-distribuicao");
	if (caixaPizza) ligarPizza(caixaPizza);
	const porSimbolo = new Map(ativos.map((a) => [a.sym, a]));
	raiz.querySelectorAll("[data-sym]").forEach((el) =>
		el.addEventListener("click", () => abrirAtivo(porSimbolo.get(el.dataset.sym).arquivo)),
	);
	// Vender/Resgatar abrem a janela do ativo já com o formulário nesse modo.
	for (const [atributo, modo] of [
		["vender", "venda"],
		["resgatar", "resgate"],
	]) {
		raiz.querySelectorAll(`[data-${atributo}]`).forEach((botao) =>
			botao.addEventListener("click", (e) => {
				e.stopPropagation();
				abrirAtivo(porSimbolo.get(botao.dataset[atributo]).arquivo, { modo });
			}),
		);
	}
	raiz.querySelector('[data-acao="novo"]')?.addEventListener("click", novoAtivo);
	raiz.querySelectorAll("[data-periodo]").forEach((b) =>
		b.addEventListener("click", () => {
			periodo = b.dataset.periodo;
			desenharEvolucao();
		}),
	);
	const marcarDistribuicao = () =>
		raiz.querySelectorAll("[data-distribuir]").forEach((b) => b.classList.toggle("ativo", b.dataset.distribuir === distribuirPor));
	marcarDistribuicao();
	raiz.querySelectorAll("[data-distribuir]").forEach((b) =>
		b.addEventListener("click", () => {
			distribuirPor = b.dataset.distribuir;
			caixaPizza.innerHTML = pizza(itens);
			ligarPizza(caixaPizza);
			marcarDistribuicao();
		}),
	);
	const botaoAtualizar = raiz.querySelector('[data-acao="atualizar"]');
	botaoAtualizar?.addEventListener("click", async () => {
		botaoAtualizar.disabled = true;
		botaoAtualizar.textContent = "Atualizando…";
		await fonte.refresh().catch(() => {});
		await redesenhar();
	});
	const botaoExemplos = raiz.querySelector('[data-acao="apagar-exemplos"]');
	botaoExemplos?.addEventListener("click", async () => {
		// Primeiro clique pede confirmação; os arquivos vão para a lixeira.
		if (!botaoExemplos.classList.contains("inv-confirmar")) {
			botaoExemplos.classList.add("inv-confirmar");
			botaoExemplos.textContent = "Confirmar: apagar exemplos";
			return;
		}
		for (const a of exemplos) {
			if (obs.fileManager.trashFile) await obs.fileManager.trashFile(a.arquivo);
			else await obs.vault.trash(a.arquivo, true);
		}
		agendar();
	});
}

let ocupado = false;
let deNovo = false;
async function redesenhar() {
	if (ocupado) {
		deNovo = true;
		return;
	}
	ocupado = true;
	try {
		await desenhar();
	} catch (e) {
		raiz.innerHTML = `<div class="inv-root"><div class="inv-avisos">Erro ao montar o painel: ${esc(e?.message ?? e)}</div></div>`;
		console.error("investimentos", e);
	} finally {
		ocupado = false;
		if (deNovo) {
			deNovo = false;
			redesenhar();
		}
	}
}

// Redesenha quando o Stonks traz preços novos ou quando uma nota de ativo (ou a
// própria nota do painel) muda, enquanto esta nota estiver aberta.
const desligar = [];
let espera = null;
function agendar() {
	if (!raiz.isConnected) {
		desligar.splice(0).forEach((f) => f());
		return;
	}
	clearTimeout(espera);
	espera = setTimeout(redesenhar, 300);
}

aplicarEstilo();
raiz.innerHTML = `<div class="inv-root"><div class="inv-vazio">Carregando…</div></div>`;
// No modo de edição ao vivo, um clique no bloco abriria o código; nas partes
// clicáveis do painel o clique fica só com o painel.
raiz.addEventListener("mousedown", (e) => {
	if (e.target.closest?.("button, a, [data-sym], .inv-grafico, .inv-pizza")) e.stopPropagation();
});
await redesenhar();
desligar.push(fonte.onQuotes(agendar));
for (const evento of ["modify", "create", "delete", "rename"]) {
	const ref = obs.vault.on(evento, (arquivo, caminhoAntigo) => {
		const caminhos = [arquivo?.path, caminhoAntigo];
		if (caminhos.some((p) => p?.startsWith(`${CFG.pasta}/`) || (p && p === notaPainel?.path))) agendar();
	});
	desligar.push(() => obs.vault.offref(ref));
}
