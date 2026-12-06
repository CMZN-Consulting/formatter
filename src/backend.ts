export interface ProgramBinding {
  readonly language: string;
  readonly declarations: { readonly path: string; readonly bytes: Uint8Array };
}

export interface Source {
  readonly path: string;
  readonly absolute: string;
  readonly program?: ProgramBinding;
}

export interface Backend {
  readonly name: string;
  readonly version: string;
  claims(source: Source, text?: string): Promise<boolean>;
  format(text: string, source: Source): Promise<string>;
}
