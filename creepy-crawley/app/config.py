from functools import lru_cache

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    api_key: str = Field(default="", validation_alias="API_KEY")
    searxng_url: str = Field(
        default="http://localhost:8080",
        validation_alias="SEARXNG_URL",
    )
    request_timeout_seconds: float = Field(
        default=15.0,
        validation_alias="REQUEST_TIMEOUT_SECONDS",
    )
    max_results_limit: int = Field(
        default=20,
        validation_alias="MAX_RESULTS_LIMIT",
    )
    search_cache_ttl_seconds: int = Field(
        default=180,
        validation_alias="SEARCH_CACHE_TTL_SECONDS",
    )
    search_cache_max_items: int = Field(
        default=64,
        validation_alias="SEARCH_CACHE_MAX_ITEMS",
    )
    # Comma-separated list: searxng,tavily,exa
    search_providers: list[str] = Field(
        default_factory=lambda: ["searxng", "tavily", "exa"],
        validation_alias="SEARCH_PROVIDERS",
    )
    tavily_api_key: str = Field(default="", validation_alias="TAVILY_API_KEY")
    exa_api_key: str = Field(default="", validation_alias="EXA_API_KEY")

    model_config = SettingsConfigDict(
        env_file=(".env", ".environment"),
        extra="ignore",
    )

    @field_validator("search_providers", mode="before")
    @classmethod
    def split_providers(cls, value):
        if value is None or value == "":
            return ["searxng", "tavily", "exa"]
        if isinstance(value, str):
            parts = [part.strip().lower() for part in value.split(",") if part.strip()]
            return parts or ["searxng"]
        if isinstance(value, list):
            return [str(part).strip().lower() for part in value if str(part).strip()]
        return ["searxng"]


@lru_cache
def get_settings() -> Settings:
    return Settings()
