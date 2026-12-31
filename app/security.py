"""Validate IAM access tokens against the issuer's published signing keys."""

import time
from typing import Any

import httpx
import jwt

from app.config import Settings

_key_cache: dict[str, tuple[float, dict[str, Any]]] = {}


class IAMKeysUnavailable(Exception):
    pass


async def verify_access_token(token: str, settings: Settings) -> dict[str, Any]:
    issuer = settings.iam_issuer.rstrip("/")
    jwks_url = settings.iam_jwks_url or f"{issuer}/oauth2/jwks"
    now = time.monotonic()
    cached = _key_cache.get(jwks_url)
    if cached is None or cached[0] <= now:
        try:
            async with httpx.AsyncClient(timeout=5) as client:
                response = await client.get(jwks_url)
                response.raise_for_status()
                key_set = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            raise IAMKeysUnavailable("Could not load IAM signing keys") from exc
        if not isinstance(key_set, dict) or not isinstance(key_set.get("keys"), list) or not key_set["keys"]:
            raise IAMKeysUnavailable("IAM signing keys are unavailable")
        _key_cache[jwks_url] = (now + 300, key_set)
    else:
        key_set = cached[1]

    try:
        header = jwt.get_unverified_header(token)
        if header.get("alg") != "RS256" or not isinstance(header.get("kid"), str):
            raise ValueError("Unsupported token signing key")
        jwk = next(
            item for item in key_set["keys"]
            if isinstance(item, dict) and item.get("kid") == header["kid"] and item.get("kty") == "RSA"
        )
        signing_key = jwt.PyJWK.from_dict(jwk).key
        options = {"require": ["exp", "iat", "sub"], "verify_aud": bool(settings.iam_audience)}
        claims = jwt.decode(
            token,
            signing_key,
            algorithms=["RS256"],
            issuer=issuer,
            audience=settings.iam_audience or None,
            options=options,
        )
    except (jwt.PyJWTError, StopIteration, TypeError, KeyError) as exc:
        raise ValueError("IAM access token failed validation") from exc
    if not isinstance(claims.get("sub"), str) or not claims["sub"]:
        raise ValueError("IAM token subject is missing")
    if claims.get("user_uuid") != claims["sub"]:
        raise ValueError("IAM access token is required")
    return claims
