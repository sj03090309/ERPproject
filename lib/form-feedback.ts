export function focusFirstError(form: HTMLFormElement | null) {
  if (!form) return;
  const field = form.querySelector<HTMLElement>('input[aria-invalid="true"], select[aria-invalid="true"], textarea[aria-invalid="true"], input:invalid, select:invalid, textarea:invalid');
  if (field) { field.focus(); field.scrollIntoView({ block: 'center', behavior: 'auto' }); }
}

export function normalizeOtp(value: string): string {
  return value.replace(/[\s\u200B-\u200D\uFEFF-]/g, '');
}
