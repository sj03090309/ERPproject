export function downloadFile(blob: Blob, filename: string) {
  const url=URL.createObjectURL(blob);
  const anchor=document.createElement('a');
  anchor.href=url;anchor.download=filename;anchor.hidden=true;anchor.rel='noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  // Safari may start consuming the object URL after the synchronous click.
  setTimeout(()=>URL.revokeObjectURL(url),10000);
}
