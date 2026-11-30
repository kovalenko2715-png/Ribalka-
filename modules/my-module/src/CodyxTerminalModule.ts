import { NativeModule, requireNativeModule } from 'expo';
import type { CodyxCommandResult, CodyxFile } from './CodyxTerminal.types';

declare class CodyxTerminalModule extends NativeModule<{}> {
  getWorkspaceDirectory(): Promise<string>;
  listFiles(): Promise<CodyxFile[]>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<boolean>;
  runCommand(command: string, workingDirectory: string): Promise<CodyxCommandResult>;
}

export default requireNativeModule<CodyxTerminalModule>('CodyxTerminal');
