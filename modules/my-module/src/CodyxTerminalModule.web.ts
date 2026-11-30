import { registerWebModule, NativeModule } from 'expo';
import type { CodyxCommandResult, CodyxFile } from './CodyxTerminal.types';

// CodyxTerminalModule is not available on the web platform.
class CodyxTerminalModule extends NativeModule<{}> {
  async getWorkspaceDirectory(): Promise<string> {
    throw new Error('The local terminal is available only in the Android app.');
  }

  async listFiles(): Promise<CodyxFile[]> {
    throw new Error('The local terminal is available only in the Android app.');
  }

  async readFile(_path: string): Promise<string> {
    throw new Error('The local terminal is available only in the Android app.');
  }

  async writeFile(_path: string, _content: string): Promise<boolean> {
    throw new Error('The local terminal is available only in the Android app.');
  }

  async runCommand(_command: string, _workingDirectory: string): Promise<CodyxCommandResult> {
    throw new Error('The local terminal is available only in the Android app.');
  }
}

export default registerWebModule(CodyxTerminalModule, 'CodyxTerminalModule');
