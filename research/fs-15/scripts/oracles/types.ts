import type { Result } from '../lib/canon.ts';
import type { Statement } from '../corpus.ts';
export interface Oracle {
  name: string;
  run(s: Statement): Promise<Result>;
  close(): Promise<void>;
}
