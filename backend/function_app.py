"""SD Surf buoy backend (Azure Functions, Python v2 programming model).

refresh_buoys  timer, every 15 min  -> fetch NDBC files, write surf/buoys.json to Blob Storage
get_buoys      GET /api/buoys       -> serve that blob to the web app (CORS set on the Function App)

Storage access uses the app's managed identity (no keys): the "AzureWebJobsStorage"
connection resolves to AzureWebJobsStorage__accountName/__credential/__clientId settings.
"""

import json
import logging
from datetime import datetime, timezone

import azure.functions as func

import buoys

app = func.FunctionApp()

BLOB_PATH = "surf/buoys.json"
STALE_AFTER_MIN = 40   # if the timer has stalled, the HTTP endpoint refreshes itself


@app.timer_trigger(arg_name="timer", schedule="0 */15 * * * *", run_on_startup=False, use_monitor=True)
@app.blob_output(arg_name="out", path=BLOB_PATH, connection="AzureWebJobsStorage")
def refresh_buoys(timer: func.TimerRequest, out: func.Out[str]) -> None:
    if timer.past_due:
        logging.warning("refresh_buoys is running late")
    out.set(json.dumps(buoys.fetch_all()))


def _age_minutes(payload: dict) -> float:
    try:
        made = datetime.fromisoformat(payload["generatedAt"])
        return (datetime.now(timezone.utc) - made).total_seconds() / 60
    except (KeyError, ValueError, TypeError):
        return float("inf")


@app.route(route="buoys", methods=["GET"], auth_level=func.AuthLevel.ANONYMOUS)
@app.blob_input(arg_name="current", path=BLOB_PATH, connection="AzureWebJobsStorage")
@app.blob_output(arg_name="out", path=BLOB_PATH, connection="AzureWebJobsStorage")
def get_buoys(req: func.HttpRequest, current: str, out: func.Out[str]) -> func.HttpResponse:
    payload = None
    if current:
        try:
            payload = json.loads(current)
        except json.JSONDecodeError:
            logging.error("stored buoys.json is not valid JSON; refetching")

    # First run (no blob yet) or the timer has stopped: refresh inline so the app still works.
    if payload is None or _age_minutes(payload) > STALE_AFTER_MIN:
        try:
            payload = buoys.fetch_all()
            out.set(json.dumps(payload))
        except Exception:
            logging.exception("inline buoy refresh failed")
            if payload is None:
                return func.HttpResponse(json.dumps({"error": "buoy data unavailable"}),
                                         status_code=503, mimetype="application/json")

    return func.HttpResponse(
        json.dumps(payload),
        mimetype="application/json",
        headers={"Cache-Control": "public, max-age=300"},
    )
