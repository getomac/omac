"""The deliberately small JSON Schema vocabulary used by api.schema.json.

No dependency and no server import. Unknown keywords are errors, including in
branches not selected by an instance: extending the schema requires extending
this validator too. JSON paths in errors point to the rejected value.
"""

import re


ANNOTATIONS = {"$schema", "$id", "title", "description", "$comment", "$defs"}
KEYWORDS = ANNOTATIONS | {"type", "properties", "required", "additionalProperties",
                          "items", "enum", "const", "pattern", "minimum", "maxItems",
                          "anyOf", "oneOf", "$ref"}
TYPES = {
    "null": lambda v: v is None,
    "boolean": lambda v: isinstance(v, bool),
    "integer": lambda v: isinstance(v, (int, float)) and not isinstance(v, bool) and v % 1 == 0,
    "number": lambda v: isinstance(v, (int, float)) and not isinstance(v, bool),
    "string": lambda v: isinstance(v, str),
    "array": lambda v: isinstance(v, list),
    "object": lambda v: isinstance(v, dict),
}


def validate(instance, schema, ref):
    """Return errors for instance against a local reference in schema."""
    def resolve(reference):
        if not reference.startswith("#/$defs/"):
            raise ValueError("not a local definition: " + reference)
        value = schema
        for part in reference[2:].split("/"):
            value = value[part.replace("~1", "/").replace("~0", "~")]
        return value

    def vocabulary(node):
        if isinstance(node, bool):
            return
        unknown = set(node) - KEYWORDS
        if unknown:
            raise ValueError("unsupported schema keywords: " + ", ".join(sorted(unknown)))
        types = node.get("type", [])
        for kind in ([types] if isinstance(types, str) else types):
            if kind not in TYPES:
                raise ValueError("unsupported type: " + kind)
        if "$ref" in node:
            resolve(node["$ref"])
        for key in ("$defs", "properties"):
            for child in node.get(key, {}).values():
                vocabulary(child)
        for key in ("items", "additionalProperties"):
            if key in node:
                vocabulary(node[key])
        for key in ("anyOf", "oneOf"):
            for child in node.get(key, []):
                vocabulary(child)

    def equal(a, b):
        # JSON distinguishes booleans from numbers; Python's == does not.
        if isinstance(a, bool) != isinstance(b, bool):
            return False
        if isinstance(a, list) and isinstance(b, list):
            return len(a) == len(b) and all(equal(x, y) for x, y in zip(a, b))
        if isinstance(a, dict) and isinstance(b, dict):
            return a.keys() == b.keys() and all(equal(a[key], b[key]) for key in a)
        return a == b

    def check(value, node, path):
        if isinstance(node, bool):
            return [] if node else [path + ": forbidden value"]
        errors = []
        if "$ref" in node:
            errors.extend(check(value, resolve(node["$ref"]), path))
        types = node.get("type")
        if types is not None:
            kinds = [types] if isinstance(types, str) else types
            if not any(TYPES[kind](value) for kind in kinds):
                return errors + [path + ": expected " + " or ".join(kinds)]
        if "enum" in node and not any(equal(value, v) for v in node["enum"]):
            errors.append(path + ": outside enum")
        if "const" in node and not equal(value, node["const"]):
            errors.append(path + ": wrong constant")
        if isinstance(value, dict):
            for key in node.get("required", []):
                if key not in value:
                    errors.append(path + "." + key + ": missing required field")
            properties = node.get("properties", {})
            for key, child in value.items():
                rule = properties.get(key, node.get("additionalProperties", True))
                errors.extend(check(child, rule, path + "." + key))
        if isinstance(value, list):
            if "maxItems" in node and len(value) > node["maxItems"]:
                errors.append(path + ": too many items")
            if "items" in node:
                for index, child in enumerate(value):
                    errors.extend(check(child, node["items"], "%s[%d]" % (path, index)))
        if isinstance(value, str) and "pattern" in node and re.search(node["pattern"], value) is None:
            errors.append(path + ": pattern mismatch")
        if TYPES["number"](value) and "minimum" in node and value < node["minimum"]:
            errors.append(path + ": below minimum")
        for keyword in ("anyOf", "oneOf"):
            if keyword in node:
                matches = sum(not check(value, branch, path) for branch in node[keyword])
                if matches == 0 or (keyword == "oneOf" and matches != 1):
                    errors.append(path + ": does not match " + keyword)
        return errors

    vocabulary(schema)
    return check(instance, resolve(ref), "$")
