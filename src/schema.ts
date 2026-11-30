import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server";

function withoutDialectMarker(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutDialectMarker);
  if (value !== null && typeof value === "object") {
    const cleaned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key === "$schema") continue;
      cleaned[key] = withoutDialectMarker(entry);
    }
    return cleaned;
  }
  return value;
}

export function dialectNeutral<S extends StandardSchemaWithJSON>(schema: S): S {
  const standard = schema["~standard"];
  return {
    "~standard": {
      ...standard,
      jsonSchema: {
        input: (options: Parameters<typeof standard.jsonSchema.input>[0]) =>
          withoutDialectMarker(standard.jsonSchema.input(options)) as Record<string, unknown>,
        output: (options: Parameters<typeof standard.jsonSchema.output>[0]) =>
          withoutDialectMarker(standard.jsonSchema.output(options)) as Record<string, unknown>,
      },
    },
  } as unknown as S;
}
