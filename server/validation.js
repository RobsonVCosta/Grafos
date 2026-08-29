import { z } from "zod";
import { badRequest } from "./errors.js";

export function validate(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) throw badRequest("Validation failed.", result.error.flatten());
  return result.data;
}

export const publicId = z.string().uuid();
export const version = z.coerce.number().int().positive().optional();
export const pagination = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.coerce.number().int().positive().optional()
});

export function requestedVersion(req, body = req.body) {
  const header = req.get("if-match")?.replaceAll('"', "");
  const value = header || body?._version || body?.version;
  return value == null ? null : Number(value);
}

