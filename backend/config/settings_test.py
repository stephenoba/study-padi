"""Settings for pytest and mypy: local defaults, plus a fast password hasher."""

import os

os.environ["DEBUG"] = "true"

from config.settings import *  # noqa: F403

WHITENOISE_AUTOREFRESH = True  # don't expect collectstatic to have run
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
