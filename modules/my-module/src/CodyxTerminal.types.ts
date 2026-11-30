export type CodyxFile = {
  name: string;
  path: string;
  type: 'file';
};

export type CodyxCommandResult = {
  exitCode: number;
  output: string;
  timedOut: boolean;
  workingDirectory: string;
};
