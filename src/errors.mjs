export class RuntimeError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = 'RuntimeError';
    this.code = code;
    this.detail = detail;
  }
}
