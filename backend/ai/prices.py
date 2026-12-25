"""What OpenAI charges. Local models are free."""

# US dollars for a million tokens, in and out. From developers.openai.com/api/docs/pricing on
# 24 December 2026. frontend/src/models.ts mentions what a lesson costs.
PRICES = {"gpt-6-luna": (0.10, 0.50), "gpt-6.1-terra": (1.00, 5.00)}


def dollars(model: str, tokens_in: float, tokens_out: float) -> float:
    price_in, price_out = PRICES[model]
    return (tokens_in * price_in + tokens_out * price_out) / 1_000_000
