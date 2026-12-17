export function isDmAiEnabled(value: string | undefined = process.env.ENABLE_DM_AI): boolean {
  return value?.trim().toLowerCase() === 'true';
}
