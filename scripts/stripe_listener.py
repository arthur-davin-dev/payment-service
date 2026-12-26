"""Forward sandbox Checkout events with the API key from the project .env."""

import os
import re
import subprocess
from pathlib import Path

from dotenv import dotenv_values

settings = dotenv_values(Path(__file__).resolve().parents[1] / ".env")
key = settings.get("STRIPE_SECRET_KEY") or ""
if not key.startswith("sk_test_"):
    raise SystemExit("Set STRIPE_SECRET_KEY to a Stripe test key.")
env = dict(os.environ, STRIPE_API_KEY=key)
args = [
    "stripe",
    "listen",
    "--events",
    "checkout.session.completed,checkout.session.async_payment_succeeded,"
    "checkout.session.async_payment_failed,checkout.session.expired",
    "--forward-to",
    "http://127.0.0.1:8000/api/payments/webhooks/stripe",
]
with subprocess.Popen(
    args, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True
) as listener:
    for line in listener.stdout:
        match = re.search(r"whsec_\w+", line)
        if match and match[0] != settings.get("STRIPE_WEBHOOK_SECRET"):
            listener.terminate()
            raise SystemExit(
                "Webhook secret mismatch. Update STRIPE_WEBHOOK_SECRET and restart FastAPI."
            )
        print(re.sub(r"whsec_\w+|sk_test_\w+", "[redacted]", line), flush=True)
