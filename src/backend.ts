export interface ProgramBinding {
  readonly language: string;
  readonly declarations: { readonly path: string; readonly bytes: Uint8Array };
}

export interface Source {
  readonly path: string;
  readonly absolute: string;
  readonly program?: ProgramBinding;
}

interface Printer {
  readonly name: string;
  readonly version: string;
  claims(source: Source, text?: string): Promise<boolean>;
}

export interface Backend extends Printer {
  format(text: string, source: Source): Promise<string>;
}

export interface ByteBackend extends Printer {
  formatBytes(bytes: Uint8Array, source: Source): Promise<Uint8Array>;
}

export type FormatterBackend = Backend | ByteBackend;
