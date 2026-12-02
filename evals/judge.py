"""LLM judge for DeepEval, served by the LiteLLM proxy (OpenAI-compatible)."""
import json
import os
import re

from deepeval.models import DeepEvalBaseLLM
from openai import AsyncOpenAI, OpenAI


class LiteLLMJudge(DeepEvalBaseLLM):
    def __init__(self):
        self.model = os.environ.get("JUDGE_MODEL") or os.environ.get("SKETCH_MODEL", "claude-sonnet-5-5")
        base = os.environ["LITELLM_BASE_URL"].rstrip("/") + "/v1"
        key = os.environ["LITELLM_API_KEY"]
        self.sync = OpenAI(base_url=base, api_key=key)
        self.aio = AsyncOpenAI(base_url=base, api_key=key)

    def load_model(self):
        return self.sync

    def _kw(self, prompt):
        return dict(
            model=self.model,
            messages=[{"role": "user", "content": prompt}],
            max_tokens=8000,
            extra_body={"reasoning_effort": "low"},
        )

    def generate(self, prompt: str, schema=None):
        text = self.sync.chat.completions.create(**self._kw(prompt)).choices[0].message.content or ""
        return self._parse(text, schema)

    async def a_generate(self, prompt: str, schema=None):
        r = await self.aio.chat.completions.create(**self._kw(prompt))
        return self._parse(r.choices[0].message.content or "", schema)

    @staticmethod
    def _parse(text, schema):
        if schema is None:
            return text
        m = re.search(r"\{.*\}", text, re.S)
        return schema(**json.loads(m.group(0) if m else text))

    def get_model_name(self):
        return f"litellm/{self.model}"
