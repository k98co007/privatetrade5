const gridElement = document.getElementById("chart-grid");
const layoutSelect = document.getElementById("layout-select");
const openWindowButton = document.getElementById("open-window-button");
const panelTemplate = document.getElementById("chart-panel-template");
const globalSymbolForm = document.getElementById("global-symbol-form");
const symbolFormIndexInput = document.getElementById("symbol-form-index");
const symbolLabelInput = document.getElementById("symbol-label-input");
const symbolCodeInput = document.getElementById("symbol-code-input");
const saveSymbolButton = document.getElementById("save-symbol-button");
const cancelSymbolEditButton = document.getElementById("cancel-symbol-edit-button");
const resetSymbolsButton = document.getElementById("reset-symbols-button");
const symbolManagerStatus = document.getElementById("symbol-manager-status");
const globalSymbolList = document.getElementById("global-symbol-list");

const layoutCounts = {
    "2x2": 4,
    "3x2": 6,
};

const intervalOptions = ["1m", "5m", "10m", "15m", "30m", "60m"];
const palette = {
    rise: "#d11f45",
    fall: "#155eef",
    grid: "rgba(16, 32, 51, 0.09)",
    text: "#102033",
    background: "#f4f8fb",
    ma5: "#f97316",
    ma20: "#0f766e",
    ma60: "#7c3aed",
    ma120: "#111827",
};
const symbolsStorageKey = "privatetrade5:global-symbols";

let defaultSymbols = [];
let symbols = [];
let panels = [];

function cloneSymbols(items) {
    return items.map((item) => ({
        label: item.label,
        symbol: item.symbol,
    }));
}

function normalizeSymbolEntry(entry) {
    return {
        label: String(entry.label ?? "").trim(),
        symbol: String(entry.symbol ?? "").trim().toUpperCase(),
    };
}

function loadStoredSymbols() {
    try {
        const raw = window.localStorage.getItem(symbolsStorageKey);
        if (!raw) {
            return null;
        }

        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
            return null;
        }

        const normalized = parsed
            .map(normalizeSymbolEntry)
            .filter((item) => item.label && item.symbol);

        return normalized.length > 0 ? normalized : null;
    } catch {
        return null;
    }
}

function persistSymbols() {
    window.localStorage.setItem(symbolsStorageKey, JSON.stringify(symbols));
}

function setSymbolManagerStatus(message, isError = false) {
    symbolManagerStatus.textContent = message;
    symbolManagerStatus.className = isError ? "status-error" : "";
}

function resetSymbolForm() {
    symbolFormIndexInput.value = "";
    symbolLabelInput.value = "";
    symbolCodeInput.value = "";
    saveSymbolButton.textContent = "종목 추가";
    setSymbolManagerStatus("모든 카드가 아래 종목 목록을 공유합니다.");
}

function renderSymbolList() {
    if (symbols.length === 0) {
        globalSymbolList.innerHTML = '<div class="symbol-empty">최소 1개 이상의 종목이 필요합니다.</div>';
        return;
    }

    globalSymbolList.innerHTML = symbols
        .map((item, index) => `
            <article class="symbol-row">
                <div class="symbol-row-main">
                    <span class="symbol-row-label">${item.label}</span>
                    <span class="symbol-row-code">${item.symbol}</span>
                </div>
                <div class="symbol-row-actions">
                    <button type="button" class="ghost-button" data-action="edit" data-index="${index}">수정</button>
                    <button type="button" data-action="delete" data-index="${index}">삭제</button>
                </div>
            </article>
        `)
        .join("");
}

function refreshPanelSymbolOptions() {
    panels.forEach((panel) => {
        const previousValue = panel.symbolSelect.value;
        createSymbolOptions(panel.symbolSelect);

        if (symbols.some((item) => item.symbol === previousValue)) {
            panel.symbolSelect.value = previousValue;
            return;
        }

        panel.symbolSelect.value = symbols[0]?.symbol ?? "";
        panel.title.textContent = panel.symbolSelect.value
            ? `${panel.symbolSelect.value} · ${panel.dateInput.value} · ${panel.intervalSelect.value}`
            : "차트를 불러오세요";
    });

    writeUrlState();
}

function applyGlobalSymbolList(nextSymbols, message) {
    symbols = cloneSymbols(nextSymbols);
    persistSymbols();
    renderSymbolList();
    refreshPanelSymbolOptions();
    resetSymbolForm();
    setSymbolManagerStatus(message);
}

function getDefaultPanelState(index) {
    return {
        symbol: symbols[index]?.symbol ?? symbols[0]?.symbol ?? "",
        date: getDefaultDate(),
        interval: index % 2 === 0 ? "5m" : "15m",
    };
}

function parsePanelState(value) {
    if (!value) {
        return null;
    }

    const [symbol = "", date = "", interval = ""] = value.split("~");
    if (!symbol || !date || !intervalOptions.includes(interval)) {
        return null;
    }

    return { symbol, date, interval };
}

function readUrlState() {
    const params = new URLSearchParams(window.location.search);
    const layout = params.get("layout");
    const normalizedLayout = layoutCounts[layout] ? layout : "2x2";
    const panelStates = [];

    for (let index = 0; index < layoutCounts[normalizedLayout]; index += 1) {
        const panelState = parsePanelState(params.get(`p${index}`));
        panelStates.push(panelState);
    }

    return { layout: normalizedLayout, panelStates };
}

function writeUrlState() {
    const params = new URLSearchParams();
    params.set("layout", layoutSelect.value);

    panels.forEach((panel, index) => {
        const state = `${panel.symbolSelect.value}~${panel.dateInput.value}~${panel.intervalSelect.value}`;
        params.set(`p${index}`, state);
    });

    const nextUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState({}, "", nextUrl);
}

function formatDate(date) {
    return date.toISOString().slice(0, 10);
}

function getDefaultDate() {
    const date = new Date();
    date.setDate(date.getDate() - 1);
    return formatDate(date);
}

function updateGridLayout(layout) {
    gridElement.classList.remove("layout-2x2", "layout-3x2");
    gridElement.classList.add(`layout-${layout}`);
}

function createSeries(chart, kind, options) {
    if (kind === "candlestick" && typeof chart.addCandlestickSeries === "function") {
        return chart.addCandlestickSeries(options);
    }

    if (kind === "line" && typeof chart.addLineSeries === "function") {
        return chart.addLineSeries(options);
    }

    if (typeof chart.addSeries === "function") {
        const seriesType = kind === "candlestick"
            ? LightweightCharts.CandlestickSeries
            : LightweightCharts.LineSeries;

        if (!seriesType) {
            throw new Error("지원되지 않는 차트 라이브러리 버전입니다.");
        }

        return chart.addSeries(seriesType, options);
    }

    throw new Error("차트 시리즈 API를 찾을 수 없습니다.");
}

function toChartTime(value) {
    if (typeof value === "number") {
        return value;
    }

    return Math.floor(Date.parse(`${value}Z`) / 1000);
}

function normalizeCandles(candles) {
    return candles.map((candle) => ({
        time: toChartTime(candle.time),
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
    }));
}

function normalizeLine(points) {
    return points.map((point) => ({
        time: toChartTime(point.time),
        value: point.value,
    }));
}

function formatTooltipTime(unixSeconds) {
    const date = new Date(unixSeconds * 1000);
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");
    const hours = String(date.getUTCHours()).padStart(2, "0");
    const minutes = String(date.getUTCMinutes()).padStart(2, "0");
    return `${year}-${month}-${day} ${hours}:${minutes}`;
}

function formatPrice(value) {
    return new Intl.NumberFormat("ko-KR", {
        maximumFractionDigits: 2,
    }).format(value);
}

function hideTooltip(panel) {
    panel.tooltip.hidden = true;
}

function updateTooltipPosition(panel, point) {
    const hostRect = panel.chartHost.getBoundingClientRect();
    const tooltipWidth = panel.tooltip.offsetWidth || 180;
    const tooltipHeight = panel.tooltip.offsetHeight || 96;
    const nextLeft = Math.min(Math.max(point.x + 14, 12), hostRect.width - tooltipWidth - 12);
    const nextTop = Math.min(Math.max(point.y + 14, 12), hostRect.height - tooltipHeight - 12);
    panel.tooltip.style.left = `${nextLeft}px`;
    panel.tooltip.style.top = `${nextTop}px`;
}

function bindTooltip(panel) {
    panel.chartParts.chart.subscribeCrosshairMove((param) => {
        if (!param.point || !param.time || !param.seriesData) {
            hideTooltip(panel);
            return;
        }

        const { x, y } = param.point;
        const width = panel.chartHost.clientWidth;
        const height = panel.chartHost.clientHeight;
        if (x < 0 || y < 0 || x > width || y > height) {
            hideTooltip(panel);
            return;
        }

        const candle = param.seriesData.get(panel.chartParts.candleSeries);
        if (!candle || typeof candle.open !== "number") {
            hideTooltip(panel);
            return;
        }

        panel.tooltip.innerHTML = `
            <span class="chart-tooltip-time">${formatTooltipTime(param.time)}</span>
            <div class="chart-tooltip-grid">
                <span class="chart-tooltip-label">시가</span><span class="chart-tooltip-value">${formatPrice(candle.open)}</span>
                <span class="chart-tooltip-label">고가</span><span class="chart-tooltip-value">${formatPrice(candle.high)}</span>
                <span class="chart-tooltip-label">저가</span><span class="chart-tooltip-value">${formatPrice(candle.low)}</span>
                <span class="chart-tooltip-label">종가</span><span class="chart-tooltip-value">${formatPrice(candle.close)}</span>
            </div>
        `;
        panel.tooltip.hidden = false;
        updateTooltipPosition(panel, param.point);
    });
}

function buildChart(container) {
    const chart = LightweightCharts.createChart(container, {
        autoSize: true,
        layout: {
            background: { color: palette.background },
            textColor: palette.text,
            fontFamily: '"Space Grotesk", "Noto Sans KR", sans-serif',
        },
        grid: {
            vertLines: { color: palette.grid },
            horzLines: { color: palette.grid },
        },
        rightPriceScale: {
            borderColor: "rgba(16, 32, 51, 0.12)",
        },
        timeScale: {
            borderColor: "rgba(16, 32, 51, 0.12)",
            timeVisible: true,
            secondsVisible: false,
        },
        crosshair: {
            mode: LightweightCharts.CrosshairMode.Normal,
        },
        handleScroll: {
            mouseWheel: true,
            pressedMouseMove: true,
            horzTouchDrag: true,
            vertTouchDrag: true,
        },
        handleScale: {
            axisPressedMouseMove: true,
            mouseWheel: true,
            pinch: true,
        },
    });

    const candleSeries = createSeries(chart, "candlestick", {
        upColor: palette.rise,
        downColor: palette.fall,
        borderUpColor: palette.rise,
        borderDownColor: palette.fall,
        wickUpColor: palette.rise,
        wickDownColor: palette.fall,
    });

    const movingAverageSeries = {
        5: createSeries(chart, "line", { color: palette.ma5, lineWidth: 2, priceLineVisible: false, lastValueVisible: false }),
        20: createSeries(chart, "line", { color: palette.ma20, lineWidth: 2, priceLineVisible: false, lastValueVisible: false }),
        60: createSeries(chart, "line", { color: palette.ma60, lineWidth: 2, priceLineVisible: false, lastValueVisible: false }),
        120: createSeries(chart, "line", { color: palette.ma120, lineWidth: 2, priceLineVisible: false, lastValueVisible: false }),
    };

    return { chart, candleSeries, movingAverageSeries };
}

function createSymbolOptions(selectElement) {
    selectElement.innerHTML = "";
    symbols.forEach(({ label, symbol }) => {
        const option = document.createElement("option");
        option.value = symbol;
        option.textContent = `${label} (${symbol})`;
        selectElement.appendChild(option);
    });
}

function setStatus(panel, message, className = "") {
    panel.status.textContent = message;
    panel.status.className = className;
}

async function fetchSymbols() {
    const response = await fetch("/api/symbols");
    if (!response.ok) {
        throw new Error("종목 목록을 불러오지 못했습니다.");
    }

    const payload = await response.json();
    defaultSymbols = cloneSymbols(payload.symbols ?? []);
    symbols = loadStoredSymbols() ?? cloneSymbols(defaultSymbols);
    renderSymbolList();
}

async function loadPanelData(panel) {
    const symbol = panel.symbolSelect.value;
    const date = panel.dateInput.value;
    const interval = panel.intervalSelect.value;

    if (!symbol || !date || !intervalOptions.includes(interval)) {
        setStatus(panel, "입력값을 확인하세요", "status-error");
        return;
    }

    writeUrlState();
    setStatus(panel, "데이터 불러오는 중", "status-loading");
    panel.title.textContent = `${symbol} · ${date} · ${interval}`;

    const query = new URLSearchParams({ symbol, date, interval });
    const response = await fetch(`/api/candles?${query.toString()}`);
    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
        const detail = payload.detail ?? "차트 데이터를 불러오지 못했습니다.";
        panel.chartParts.candleSeries.setData([]);
        Object.values(panel.chartParts.movingAverageSeries).forEach((series) => series.setData([]));
        setStatus(panel, detail, "status-error");
        return;
    }

    panel.chartParts.candleSeries.setData(normalizeCandles(payload.candles));
    Object.entries(panel.chartParts.movingAveragesMap).forEach(([period, series]) => {
        const source = payload.movingAverages?.[period] ?? [];
        series.setData(normalizeLine(source));
    });
    panel.chartParts.chart.timeScale().fitContent();
    setStatus(panel, `${payload.candles.length}개 봉 로딩 완료`);
}

function createPanel(index, initialState) {
    const fragment = panelTemplate.content.cloneNode(true);
    const symbolSelect = fragment.querySelector('[data-role="symbol"]');
    const dateInput = fragment.querySelector('[data-role="date"]');
    const intervalSelect = fragment.querySelector('[data-role="interval"]');

    createSymbolOptions(symbolSelect);

    const defaultState = getDefaultPanelState(index);
    const nextState = initialState ?? defaultState;
    symbolSelect.value = symbols.some((item) => item.symbol === nextState.symbol)
        ? nextState.symbol
        : defaultState.symbol;
    dateInput.value = nextState.date || defaultState.date;
    intervalSelect.value = intervalOptions.includes(nextState.interval)
        ? nextState.interval
        : defaultState.interval;

    gridElement.appendChild(fragment);
    const mountedPanel = gridElement.lastElementChild;
    const mountedChartHost = mountedPanel.querySelector('[data-role="chart"]');
    const chartParts = buildChart(mountedChartHost);
    chartParts.movingAveragesMap = chartParts.movingAverageSeries;

    const panel = {
        element: mountedPanel,
        chartHost: mountedChartHost,
        tooltip: mountedPanel.querySelector('[data-role="tooltip"]'),
        symbolSelect: mountedPanel.querySelector('[data-role="symbol"]'),
        dateInput: mountedPanel.querySelector('[data-role="date"]'),
        intervalSelect: mountedPanel.querySelector('[data-role="interval"]'),
        loadButton: mountedPanel.querySelector('[data-role="load"]'),
        zoomButton: mountedPanel.querySelector('[data-role="zoom"]'),
        title: mountedPanel.querySelector('[data-role="title"]'),
        status: mountedPanel.querySelector('[data-role="status"]'),
        chartParts,
    };

    bindTooltip(panel);

    panel.loadButton.addEventListener("click", () => {
        loadPanelData(panel);
    });

    [panel.symbolSelect, panel.dateInput, panel.intervalSelect].forEach((control) => {
        control.addEventListener("change", () => {
            writeUrlState();
        });
    });

    panel.zoomButton.addEventListener("click", () => {
        const expanded = panel.element.classList.toggle("is-expanded");
        panel.zoomButton.textContent = expanded ? "축소" : "확대";
        requestAnimationFrame(() => {
            panel.chartParts.chart.resize(panel.element.querySelector('[data-role="chart"]').clientWidth, panel.element.querySelector('[data-role="chart"]').clientHeight);
            panel.chartParts.chart.timeScale().fitContent();
        });
    });

    const observer = new ResizeObserver(() => {
        panel.chartParts.chart.resize(panel.element.querySelector('[data-role="chart"]').clientWidth, panel.element.querySelector('[data-role="chart"]').clientHeight);
    });
    observer.observe(panel.element);

    return panel;
}

function rebuildPanels(layout, panelStates = []) {
    panels.forEach((panel) => {
        panel.chartParts.chart.remove();
    });
    panels = [];
    gridElement.innerHTML = "";
    updateGridLayout(layout);
    layoutSelect.value = layout;

    const panelCount = layoutCounts[layout];
    for (let index = 0; index < panelCount; index += 1) {
        const panel = createPanel(index, panelStates[index] ?? null);
        panels.push(panel);
    }

    writeUrlState();

    panels.forEach((panel, index) => {
        const hasInitialState = Boolean(panelStates[index]);
        if (hasInitialState || index < Math.min(2, panels.length)) {
            loadPanelData(panel);
        }
    });
}

async function initialize() {
    try {
        await fetchSymbols();
        const urlState = readUrlState();
        rebuildPanels(urlState.layout, urlState.panelStates);
    } catch (error) {
        gridElement.innerHTML = `<section class="chart-panel"><div class="panel-meta"><span data-role="title">초기화 실패</span><span class="status-error">${error.message}</span></div></section>`;
    }
}

globalSymbolForm.addEventListener("submit", (event) => {
    event.preventDefault();

    const entry = normalizeSymbolEntry({
        label: symbolLabelInput.value,
        symbol: symbolCodeInput.value,
    });

    if (!entry.label || !entry.symbol) {
        setSymbolManagerStatus("표시 이름과 심볼을 모두 입력하세요.", true);
        return;
    }

    const editingIndex = symbolFormIndexInput.value === "" ? -1 : Number(symbolFormIndexInput.value);
    const duplicatedIndex = symbols.findIndex((item) => item.symbol === entry.symbol);
    if (duplicatedIndex !== -1 && duplicatedIndex !== editingIndex) {
        setSymbolManagerStatus("같은 심볼이 이미 목록에 있습니다.", true);
        return;
    }

    const nextSymbols = cloneSymbols(symbols);
    if (editingIndex >= 0) {
        nextSymbols[editingIndex] = entry;
        applyGlobalSymbolList(nextSymbols, `${entry.label} 종목을 수정했습니다.`);
        return;
    }

    nextSymbols.push(entry);
    applyGlobalSymbolList(nextSymbols, `${entry.label} 종목을 추가했습니다.`);
});

cancelSymbolEditButton.addEventListener("click", () => {
    resetSymbolForm();
});

resetSymbolsButton.addEventListener("click", () => {
    window.localStorage.removeItem(symbolsStorageKey);
    symbols = cloneSymbols(defaultSymbols);
    renderSymbolList();
    refreshPanelSymbolOptions();
    resetSymbolForm();
    setSymbolManagerStatus("기본 종목 목록으로 복원했습니다.");
});

globalSymbolList.addEventListener("click", (event) => {
    const actionButton = event.target.closest("button[data-action]");
    if (!actionButton) {
        return;
    }

    const index = Number(actionButton.dataset.index);
    const targetSymbol = symbols[index];
    if (!targetSymbol) {
        return;
    }

    if (actionButton.dataset.action === "edit") {
        symbolFormIndexInput.value = String(index);
        symbolLabelInput.value = targetSymbol.label;
        symbolCodeInput.value = targetSymbol.symbol;
        saveSymbolButton.textContent = "종목 수정";
        setSymbolManagerStatus(`${targetSymbol.label} 종목을 편집 중입니다.`);
        symbolLabelInput.focus();
        return;
    }

    if (symbols.length === 1) {
        setSymbolManagerStatus("최소 1개 이상의 종목은 유지해야 합니다.", true);
        return;
    }

    const nextSymbols = symbols.filter((_, symbolIndex) => symbolIndex !== index);
    applyGlobalSymbolList(nextSymbols, `${targetSymbol.label} 종목을 삭제했습니다.`);
});

layoutSelect.addEventListener("change", (event) => {
    rebuildPanels(event.target.value);
});

openWindowButton.addEventListener("click", () => {
    window.open(window.location.href, "_blank", "noopener,noreferrer");
});

initialize();
