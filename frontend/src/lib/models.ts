/** Keeps the user's model if the server still offers it, otherwise uses the server's default. */
export function pickModel(current: string | null, models: string[], serverDefault: string): string | null {
  if (current && models.includes(current)) return current;
  return models.includes(serverDefault) ? serverDefault : (models[0] ?? null);
}
