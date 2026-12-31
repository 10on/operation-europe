/** Number of the terrain type of a cell, 0..10; `rows` is the map of a campaign or of a state. */
export const terrainAt = (rows: string[], x: number, y: number): number => parseInt(rows[y][x], 16);
