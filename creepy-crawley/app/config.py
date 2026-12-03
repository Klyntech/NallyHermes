from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    api_key: str = Field(default="", validation_alias="API_KEY")
    searxng_url: str = Field(
        default="http://127.0.0.1:8080",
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
    # Comma-separated: searxng,tavily,exa  (string avoids pydantic-settings list JSON decode issues)
    search_providers: str = Field(
        default="searxng,tavily,exa,google",
        validation_alias="SEARCH_PROVIDERS",
    )
    tavily_api_key: str = Field(default="", validation_alias="TAVILY_API_KEY")
    exa_api_key: str = Field(default="", validation_alias="EXA_API_KEY")
    # Google organic results via Serper (recommended) or Programmable Search
    serper_api_key: str = Field(default="", validation_alias="SERPER_API_KEY")
    google_cse_api_key: str = Field(default="", validation_alias="GOOGLE_CSE_API_KEY")
    google_cse_cx: str = Field(default="", validation_alias="GOOGLE_CSE_CX")

    model_config = SettingsConfigDict(
        env_file=(".env", ".environment"),
        extra="ignore",
    )

    def provider_list(self) -> list[str]:
        parts = [p.strip().lower() for p in self.search_providers.split(",") if p.strip()]
        return parts or ["searxng"]


@lru_cache
def get_settings() -> Settings:
    return Settings()
