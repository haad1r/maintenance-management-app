import type { Answer, Field } from '../../../shared/procedure';

const WORDS: Record<string, string> = { pass: 'Pass', flag: 'Flag', fail: 'Fail', yes: 'Yes', no: 'No', na: 'N/A' };

/** An answer as someone reads it. */
export function answerText(f: Field, answer: Exclude<Answer, null>): string {
  const option = (id: string) => f.options.find((o) => o.id === id)?.label ?? id;
  switch (f.type) {
    case 'checkbox': return answer ? 'Checked' : 'Not checked';
    case 'inspection':
    case 'yes_no': return WORDS[answer as string] ?? String(answer);
    case 'choice': return option(answer as string);
    case 'checklist': return (answer as string[]).map(option).join(', ');
    case 'amount': return ((answer as number) / 100).toFixed(2);
    case 'files': return `${(answer as string[]).length} ${(answer as string[]).length === 1 ? 'file' : 'files'}`;
    case 'signature': return 'Signed';
    default: return String(answer);
  }
}
