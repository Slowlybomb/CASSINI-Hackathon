import time

import requests
from dotenv import dotenv_values


TOKEN_URL = "https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token"


class CopernicusError(RuntimeError):
    pass


class CopernicusClient:
    def __init__(self, env_path, session):
        values = dotenv_values(env_path)
        self.client_id = values.get("CDSE_CLIENT_ID")
        self.client_secret = values.get("CDSE_CLIENT_SECRET")
        if not self.client_id or not self.client_secret:
            raise CopernicusError("Set CDSE_CLIENT_ID and CDSE_CLIENT_SECRET in the local .env file.")
        self.session = session
        self.token = None
        self.expires_at = 0

    def _send(self, url, operation, **kwargs):
        for attempt in range(3):
            try:
                response = self.session.post(url, timeout=(10, 90), **kwargs)
            except (requests.ConnectionError, requests.Timeout):
                if attempt == 2:
                    raise CopernicusError(f"{operation} timed out or could not connect.") from None
            else:
                if response.status_code not in (429, 500, 502, 503, 504) or attempt == 2:
                    return response
                # Sentinel Hub reports Retry-After for 429 responses in milliseconds.
                if response.status_code == 429:
                    retry_after = response.headers.get("Retry-After", "")
                    if retry_after.isdecimal():
                        seconds = int(retry_after) / 1000
                        if seconds > 10:
                            return response
                        time.sleep(max(seconds, 2 ** attempt))
                        continue
            time.sleep(2 ** attempt)

    @staticmethod
    def _check(response, operation):
        status = response.status_code
        if status == 429:
            raise CopernicusError(f"{operation} hit a rate limit or account quota. Check the Sentinel Hub Dashboard.")
        if status == 403:
            raise CopernicusError(f"{operation} was denied. Check account access and quota in the Sentinel Hub Dashboard.")
        if not 200 <= status < 300:
            raise CopernicusError(f"{operation} failed (HTTP {status}).")

    def _access_token(self):
        if self.token and time.monotonic() < self.expires_at:
            return self.token
        response = self._send(
            TOKEN_URL,
            "Authentication",
            data={
                "grant_type": "client_credentials",
                "client_id": self.client_id,
                "client_secret": self.client_secret,
            },
        )
        if response.status_code in (400, 401):
            raise CopernicusError("Authentication rejected the OAuth credentials. Check the local .env file.")
        self._check(response, "Authentication")
        try:
            payload = response.json()
            self.token = payload["access_token"]
            self.expires_at = time.monotonic() + max(0, int(payload["expires_in"]) - 15)
            if not isinstance(self.token, str) or not self.token:
                raise ValueError
        except (ValueError, KeyError, TypeError):
            raise CopernicusError("Authentication returned an invalid token response.") from None
        return self.token

    def post(self, url, operation, body, accept):
        for _ in range(2):
            response = self._send(
                url,
                operation,
                json=body,
                headers={"Authorization": f"Bearer {self._access_token()}", "Accept": accept},
            )
            if response.status_code != 401:
                self._check(response, operation)
                return response
            self.token = None
        raise CopernicusError(f"{operation} could not authenticate after refreshing the access token.")
