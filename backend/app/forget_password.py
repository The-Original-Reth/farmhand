"""
For a forgotten password, on the computer Farmhand runs on:

    sudo docker compose exec api python -m app.forget_password

takes the password away. Farmhand is then open to its network until a new one is set in Settings.
"""
from __future__ import annotations

from .database import SessionLocal
from .services import access, app_settings


def forget_password(db) -> str:
    if app_settings.get(db, access.KEY) is None:
        return "No password was set."
    app_settings.put(db, access.KEY, None)
    db.commit()
    return "The password is gone. Open Farmhand and set a new one in Settings: until then anyone on your network can use it."


if __name__ == "__main__":
    with SessionLocal() as session:
        print(forget_password(session))
