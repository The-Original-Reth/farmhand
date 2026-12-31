from __future__ import annotations

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="FARMHAND_", env_file=".env")

    database_url: str = "postgresql+psycopg://farmhand:farmhand@localhost:2727/farmhand"
    storage_root: str = "./storage"
    # The Storage settings page may only pick folders under here (where network
    # shares get mounted for the container). Empty = the parent of storage_root.
    storage_browse_root: str = ""
    host: str = "0.0.0.0"
    port: int = 4545
    # Other addresses Farmhand's page may be opened at than port 3636 of the API's own, comma-separated (own_page.py)
    cors_origins: str = ""

    # go2rtc, the video relay that plays RTSP cameras (a Buddy3D's) to the browser: the container beside this one
    go2rtc_url: str = "http://go2rtc:1984"

    # Rolling-window versioning, per spec
    full_file_version_window: int = 5


settings = Settings()
