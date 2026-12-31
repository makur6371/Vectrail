export type MediaUrlResolver = (filePath: string) => string;
export type TextFileReader = (filePath: string) => Promise<string | undefined>;

const defaultMediaUrlResolver: MediaUrlResolver = (filePath: string) =>
  `vectrail-media://local?path=${encodeURIComponent(filePath)}`;

const defaultTextFileReader: TextFileReader = async (filePath: string) => {
  if (typeof window !== 'undefined' && window.vectrail?.readTextFile) {
    return window.vectrail.readTextFile(filePath);
  }
  return undefined;
};

let activeMediaUrlResolver: MediaUrlResolver = defaultMediaUrlResolver;
let activeTextFileReader: TextFileReader = defaultTextFileReader;

export function setMediaUrlResolver(resolver?: MediaUrlResolver): void {
  activeMediaUrlResolver = resolver ?? defaultMediaUrlResolver;
}

export function setTextFileReader(reader?: TextFileReader): void {
  activeTextFileReader = reader ?? defaultTextFileReader;
}

export function resolveMediaUrl(filePath: string): string {
  return activeMediaUrlResolver(filePath);
}

export async function readExternalTextFile(filePath: string): Promise<string | undefined> {
  return activeTextFileReader(filePath);
}
