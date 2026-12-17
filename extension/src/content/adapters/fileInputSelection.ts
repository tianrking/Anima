/** Browser file-picker accepts are advisory; match before choosing a picker. */
export function inputAcceptsFile(accept: string, file: { name: string; type: string }): boolean {
  if (!accept.trim()) return true;
  const mime = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  return accept.split(',').some(raw => {
    const token = raw.trim().toLowerCase();
    if (!token) return false;
    if (token.startsWith('.')) return name.endsWith(token);
    if (token.endsWith('/*')) return mime.startsWith(token.slice(0, -1));
    return token === mime;
  });
}

export function prioritizeChatGptFileInputs(file: { name: string; type: string }): string[] {
  if (file.type.startsWith('image/')) {
    return [
      'input[type="file"][aria-label="Attach photos"]',
      'input[type="file"][aria-label="Attach photos or videos"]',
      'input[type="file"][aria-label="Attach files"]',
      'input[type="file"][multiple]',
      'input[type="file"]',
    ];
  }
  if (file.type.startsWith('video/')) {
    return [
      'input[type="file"][aria-label="Attach photos or videos"]',
      'input[type="file"][aria-label="Attach files"]',
      'input[type="file"][multiple]',
      'input[type="file"]',
    ];
  }
  return [
    'input[type="file"][aria-label="Attach files"]',
    'input[type="file"]:not([accept])',
    'input[type="file"][accept=""]',
    'input[type="file"][multiple]',
    'input[type="file"]',
  ];
}
