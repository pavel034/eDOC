import type { FormInstance } from 'antd';

type ErrorField = { name: (string | number)[]; errors: string[] };

/**
 * Says why a form did not save. Fields on a tab that is not open show their error out of sight,
 * so this names them, opens the first tab with a problem and scrolls to the field.
 */
export function reportInvalid(
  errorFields: ErrorField[],
  show: (text: string) => void,
  opts: { tabs?: Record<string, string>; labels?: Record<string, string>; openTab?: (key: string) => void; form?: FormInstance } = {},
) {
  if (!errorFields.length) return;
  const first = errorFields[0];
  const top = String(first.name[0]);
  const tabKey = opts.tabs?.[top];
  const where = tabKey && opts.labels?.[tabKey] ? ` on the ${opts.labels[tabKey]} tab` : '';
  const row = typeof first.name[1] === 'number' ? ` (row ${(first.name[1] as number) + 1})` : '';
  const more = errorFields.length > 1 ? ` and ${errorFields.length - 1} more` : '';
  show(`Not saved: ${first.errors[0] ?? 'a field needs attention'}${where}${row}${more}.`);
  if (tabKey && opts.openTab) opts.openTab(tabKey);
  if (opts.form) setTimeout(() => opts.form!.scrollToField(first.name, { block: 'center', behavior: 'smooth' }), 150);
}
