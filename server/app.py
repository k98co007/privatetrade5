from __future__ import annotations

from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any, cast
from zoneinfo import ZoneInfo

import pandas as pd
import yfinance as yf
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from server.symbols import SYMBOLS

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"
SUPPORTED_INTERVALS = {"1m", "5m", "10m", "15m", "30m", "60m"}
DEFAULT_SYMBOL = "005930.KS"
MAX_MOVING_AVERAGE_PERIOD = 120
LOOKBACK_LIMITS_BY_INTERVAL = {
    "1m": 7,
    "5m": 30,
    "10m": 30,
    "15m": 45,
    "30m": 45,
    "60m": 60,
}
MARKET_TIMEZONES = {
    ".KS": "Asia/Seoul",
    ".KQ": "Asia/Seoul",
}

app = FastAPI(title="Multi Chart Dashboard")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _normalize_download_frame(frame: pd.DataFrame) -> pd.DataFrame:
    if frame.empty:
        return frame

    normalized = frame.copy()
    if isinstance(normalized.columns, pd.MultiIndex):
        normalized.columns = normalized.columns.get_level_values(0)

    normalized = normalized.rename(
        columns={
            "Open": "open",
            "High": "high",
            "Low": "low",
            "Close": "close",
            "Adj Close": "adj_close",
            "Volume": "volume",
        }
    )

    required = ["open", "high", "low", "close", "volume"]
    available = [column for column in required if column in normalized.columns]
    normalized = normalized[available].copy()

    normalized.index = cast(pd.DatetimeIndex, pd.DatetimeIndex(normalized.index))

    normalized = normalized.sort_index()
    normalized = normalized[~normalized.index.duplicated(keep="last")]
    return normalized


def _resample_frame(frame: pd.DataFrame, interval: str) -> pd.DataFrame:
    if interval != "10m":
        return frame

    resampled = (
        frame.resample("10min", label="right", closed="right")
        .agg(
            {
                "open": "first",
                "high": "max",
                "low": "min",
                "close": "last",
                "volume": "sum",
            }
        )
        .dropna(subset=["open", "high", "low", "close"])
    )
    return resampled


def _get_lookback_days(interval: str) -> int:
    minutes_by_interval = {
        "1m": 1,
        "5m": 5,
        "10m": 10,
        "15m": 15,
        "30m": 30,
        "60m": 60,
    }
    interval_minutes = minutes_by_interval[interval]
    bars_per_day = max(1, 390 // interval_minutes)
    required_days = (MAX_MOVING_AVERAGE_PERIOD + bars_per_day - 1) // bars_per_day
    return min(required_days + 2, LOOKBACK_LIMITS_BY_INTERVAL[interval])


def _to_market_datetime(timestamp: pd.Timestamp, market_timezone: ZoneInfo) -> datetime:
    python_datetime = timestamp.to_pydatetime()
    if python_datetime.tzinfo is None:
        python_datetime = python_datetime.replace(tzinfo=ZoneInfo("UTC"))

    return python_datetime.astimezone(market_timezone)


def _filter_frame_by_date(frame: pd.DataFrame, selected_date: date, market_timezone: ZoneInfo) -> pd.DataFrame:
    datetime_index = cast(pd.DatetimeIndex, pd.DatetimeIndex(frame.index))
    mask = [_to_market_datetime(pd.Timestamp(timestamp), market_timezone).date() == selected_date for timestamp in datetime_index]
    return frame.loc[mask]


def _resolve_market_timezone(symbol: str) -> ZoneInfo:
    for suffix, timezone_name in MARKET_TIMEZONES.items():
        if symbol.endswith(suffix):
            return ZoneInfo(timezone_name)

    return ZoneInfo("America/New_York")


def _to_display_timestamp(timestamp: pd.Timestamp, market_timezone: ZoneInfo) -> int:
    localized = _to_market_datetime(timestamp, market_timezone)
    display_time = datetime(
        localized.year,
        localized.month,
        localized.day,
        localized.hour,
        localized.minute,
        localized.second,
        tzinfo=ZoneInfo("UTC"),
    )
    return int(display_time.timestamp())


def _calculate_moving_averages(
    frame: pd.DataFrame,
    selected_date: date,
    market_timezone: ZoneInfo,
) -> dict[str, list[dict[str, Any]]]:
    moving_averages: dict[str, list[dict[str, Any]]] = {}
    for period in (5, 20, 60, 120):
        series = frame["close"].rolling(period).mean().dropna()
        filtered_series = series.loc[
            [
                _to_market_datetime(pd.Timestamp(timestamp), market_timezone).date() == selected_date
                for timestamp in pd.DatetimeIndex(series.index)
            ]
        ]
        moving_averages[str(period)] = [
            {
                "time": _to_display_timestamp(pd.Timestamp(index), market_timezone),
                "value": round(float(value), 4),
            }
            for index, value in filtered_series.items()
        ]
    return moving_averages


def _load_intraday_data(
    symbol: str,
    selected_date: date,
    interval: str,
    market_timezone: ZoneInfo,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    base_interval = "5m" if interval == "10m" else interval
    lookback_days = _get_lookback_days(interval)
    start = datetime.combine(selected_date - timedelta(days=lookback_days), time.min)
    end = datetime.combine(selected_date + timedelta(days=1), time.min)

    downloaded = yf.download(
        symbol,
        start=start,
        end=end,
        interval=base_interval,
        auto_adjust=False,
        progress=False,
        group_by="column",
        threads=False,
        prepost=False,
    )
    if downloaded is None:
        empty_frame = pd.DataFrame()
        return empty_frame, empty_frame

    frame: pd.DataFrame = downloaded

    frame = _normalize_download_frame(frame)
    if frame.empty:
        return frame, frame

    if interval == "10m":
        frame = _resample_frame(frame, interval)

    frame = frame.dropna(subset=["open", "high", "low", "close"])
    if frame.empty:
        return frame, frame

    selected_frame = _filter_frame_by_date(frame, selected_date, market_timezone)
    return frame, selected_frame


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/symbols")
def get_symbols() -> dict[str, list[dict[str, str]]]:
    return {"symbols": SYMBOLS}


@app.get("/api/candles")
def get_candles(
    symbol: str = Query(DEFAULT_SYMBOL),
    target_date: date = Query(..., alias="date"),
    interval: str = Query("5m"),
) -> JSONResponse:
    if interval not in SUPPORTED_INTERVALS:
        raise HTTPException(status_code=400, detail="Unsupported interval")

    market_timezone = _resolve_market_timezone(symbol)

    try:
        history_frame, selected_frame = _load_intraday_data(
            symbol=symbol,
            selected_date=target_date,
            interval=interval,
            market_timezone=market_timezone,
        )
    except Exception as exc:  # pragma: no cover - network/provider failure path
        raise HTTPException(status_code=502, detail=f"Failed to fetch chart data: {exc}") from exc

    if selected_frame.empty:
        raise HTTPException(
            status_code=404,
            detail="No intraday data found for the selected symbol/date/interval",
        )

    candles = [
        {
            "time": _to_display_timestamp(pd.Timestamp(index), market_timezone),
            "open": round(float(row.open), 4),
            "high": round(float(row.high), 4),
            "low": round(float(row.low), 4),
            "close": round(float(row.close), 4),
            "volume": int(row.volume) if pd.notna(row.volume) else 0,
        }
        for index, row in selected_frame.iterrows()
    ]

    payload = {
        "symbol": symbol,
        "date": target_date.isoformat(),
        "interval": interval,
        "timezone": str(market_timezone),
        "candles": candles,
        "movingAverages": _calculate_moving_averages(history_frame, target_date, market_timezone),
    }
    return JSONResponse(payload)


app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")
