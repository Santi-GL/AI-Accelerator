"""A model that sends a nested object as JSON text is repaired before approval and dispatch."""

from src.agent.registry import Registry, coerce_arguments

SCHEMA = {
    "type": "object",
    "properties": {"budget": {"type": "object"}, "items": {"type": "array"}, "note": {"type": "string"}},
}


def test_json_text_for_an_object_or_array_is_parsed() -> None:
    fixed = coerce_arguments(SCHEMA, {"budget": '{"a": 1}', "items": "[1, 2]", "note": "{}"})
    assert fixed == {"budget": {"a": 1}, "items": [1, 2], "note": "{}"}


def test_text_that_is_not_the_declared_shape_is_left_for_validation() -> None:
    args = {"budget": "no es json", "items": '{"a": 1}'}
    assert coerce_arguments(SCHEMA, args) == args


def test_the_registry_repairs_before_dispatch() -> None:
    reg = Registry()

    @reg.tool(name="t", description="d", input_schema=SCHEMA)
    def t(budget=None, items=None, note=None):
        return budget

    assert reg.dispatch("t", {"budget": '{"x": 2}'}) == {"x": 2}
    assert reg.coerce("t", {"budget": '{"x": 2}'}) == {"budget": {"x": 2}}
