from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    APP_NAME: str = "Slash"
    PORT: int = 8000
    FRONTEND_URL: str = "http://localhost:3000"
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-3.1-flash-lite"
    RESEARCH_TIMEOUT_SECONDS: int = Field(default=100, ge=10, le=180)
    MAX_CONCURRENT_RESEARCH: int = Field(default=3, ge=1, le=20)
    RESEARCH_PER_MINUTE: int = Field(default=10, ge=1, le=100)
    CACHE_TTL_SECONDS: int = Field(default=300, ge=0, le=900)
    AMAZON_AFFILIATE_TAG: str = ""
    # Exact merchant hostname -> approved deep-link template containing {url}.
    AFFILIATE_LINKS: dict[str, str] = Field(default_factory=dict)


settings = Settings()
