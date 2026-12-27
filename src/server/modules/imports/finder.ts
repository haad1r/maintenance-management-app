import { plain } from './values';

export interface Node {
  id: string;
  name: string;
  externalId: string | null;
  deleted: boolean;
}
export type Found<N> = N | 'none' | 'several' | 'deleted';

const add = <N>(map: Map<string, N[]>, key: string, node: N) => {
  const list = map.get(key);
  if (list) list.push(node);
  else map.set(key, [node]);
};

/** Finds records by what a file calls them: a name, a path such as `A / B`, or the original ID. */
export class Finder<N extends Node> {
  private names = new Map<string, N[]>();
  private ids = new Map<string, N[]>();

  constructor(nodes: Iterable<N>, private parentOf: (n: N) => N | undefined = () => undefined) {
    for (const n of nodes) {
      add(this.names, plain(n.name), n);
      if (n.externalId) add(this.ids, n.externalId, n);
    }
  }

  /** Where several fit, `prefer` may settle it. `not` is the record that is asking. */
  find(text: string, { prefer, not }: { prefer?: (n: N) => boolean; not?: N } = {}): Found<N> {
    let left: Found<N> = 'none';
    for (const candidates of [this.names.get(plain(text)), this.onPath(text), this.ids.get(text)]) {
      const found = this.pick((candidates ?? []).filter((n) => n !== not), prefer);
      if (found === 'deleted') left = found;
      else if (found !== 'none') return found;
    }
    return left;
  }
  byId(externalId: string): Found<N> {
    return this.pick(this.ids.get(externalId) ?? []);
  }

  private pick(candidates: N[], prefer?: (n: N) => boolean): Found<N> {
    const live = candidates.filter((n) => !n.deleted);
    if (!live.length) return candidates.length ? 'deleted' : 'none';
    if (live.length === 1) return live[0]!;
    const better = prefer ? live.filter(prefer) : [];
    return better.length === 1 ? better[0]! : 'several';
  }

  private onPath(text: string): N[] {
    const path = text.split(/\s+[/>]\s+/).map(plain);
    if (path.length < 2) return [];
    const fitting = (this.names.get(path.at(-1)!) ?? []).flatMap((node) => {
      let at: N | undefined = node;
      for (const name of path.slice(0, -1).reverse()) {
        at = this.parentOf(at);
        if (!at || plain(at.name) !== name) return [];
      }
      return [{ node, whole: !this.parentOf(at) }];
    });
    // A path that starts at the top is what was meant, when it could also be the end of a longer one.
    const whole = fitting.filter((f) => f.whole);
    return (whole.length ? whole : fitting).map((f) => f.node);
  }
}

/** Names from the top down, for comparing with a path in a file. */
export function pathOf<N extends Node>(node: N | undefined, parentOf: (n: N) => N | undefined): string {
  const names: string[] = [];
  for (let at = node; at && names.length < 100; at = parentOf(at)) names.unshift(plain(at.name));
  return names.join(' / ');
}
/** Whether a record at `path` is where the file says, which may be only the last part of the path. */
export const isAt = (path: string, text: string): boolean => {
  const wanted = text.split(/\s+[/>]\s+/).map(plain).join(' / ');
  return path === wanted || path.endsWith(` / ${wanted}`);
};
