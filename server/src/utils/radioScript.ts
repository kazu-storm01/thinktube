import { z } from 'zod';

export const radioScriptSchema = z.object({
  opening: z.string().trim().min(1).max(240),
  bridges: z.array(z.string().trim().min(1).max(180)).max(49),
  closing: z.string().trim().min(1).max(240),
});

export type RadioScript = z.infer<typeof radioScriptSchema>;

export function parseRadioScript(value: unknown, itemCount: number): RadioScript | null {
  const parsed = radioScriptSchema.safeParse(value);
  if (!parsed.success || parsed.data.bridges.length !== Math.max(0, itemCount - 1)) {
    return null;
  }
  return parsed.data;
}
