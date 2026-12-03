import os

from ops_api.ops.environment.default_settings import *  # noqa: F403, F401

DEBUG = False

# Pull secrets from ACA Environment
db_username = os.getenv("PGUSER")
db_password = os.getenv("PGPASSWORD")
db_host = os.getenv("PGHOST")
db_port = os.getenv("PGPORT")
db_name = os.getenv("PGDATABASE")

OPS_FRONTEND_URL = os.getenv("OPS_FRONTEND_URL")

SQLALCHEMY_DATABASE_URI = (
    f"postgresql+psycopg2://{db_username}:{db_password}@{db_host}:{db_port}/{db_name}"  # noqa: B950
)

SQLALCHEMY_ECHO = False

AUTHLIB_OAUTH_CLIENTS = {
    "hhsams": {
        "server_metadata_url": "https://sso.acf.hhs.gov/auth/realms/ACF-AMS/.well-known/openid-configuration",
        "token_endpoint": "https://sso.acf.hhs.gov/auth/realms/ACF-AMS/protocol/openid-connect/token",
        "user_info_url": "https://sso.acf.hhs.gov/auth/realms/ACF-AMS/protocol/openid-connect/userinfo",
        "client_id": "https://ops.opre.acf.gov",
        "client_kwargs": {"scope": "openid email"},
        "aud": "https://sso.acf.hhs.gov/auth/realms/ACF-AMS/protocol/openid-connect/token",
        "redirect_uri": "https://ops.opre.acf.gov/login",
    },
}

# CSRF Protection
# This is the prefix for the Host header in the cloud environment.
HOST_HEADER_PREFIX = "opre-ops-prod-app-backend."

SUPER_USER = "SUPER_USER"

# Increase pool size for production environment
SQLALCHEMY_POOL_SIZE = 20
SQLALCHEMY_MAX_OVERFLOW = 20

# Skip Change Request for Draft->Planned status changes and in-Planned budget edits.
# Disabled in production (Change Request review remains required).
SKIP_CR_FOR_DRAFT_PLANNED = True

# Allow today/past Obligate By dates on non-Draft budget lines (issue 6443); see default_settings.py to turn it off.
ALLOW_PAST_OBLIGATE_BY_DATES = True

# Record and list "Edits That Require a Contract Modification" on Awarded agreements, and enable
# starting/reviewing a contract modification for them (OPS-3072, OPS-3268). The full flow has
# merged to main and is proven out in staging; enabled in production (overrides the
# default-OFF in default_settings.py). The procurement tracker for a started modification is
# still incomplete, so the Award & Modifications and Procurement Tracker tabs warn users of that
# gap. To turn it off here without a code change, set FLASK_ENABLE_MODIFIED_LOE_EDITS=false
# (lowercase false, or 0) on the backend container app and restart it; see default_settings.py
# for why the casing matters.
ENABLE_MODIFIED_LOE_EDITS = True
