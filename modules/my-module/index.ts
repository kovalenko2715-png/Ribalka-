// Re-export the native module. On web, it will be resolved to CodyxTerminalModule.web.ts
// and on native platforms to CodyxTerminalModule.ts
export { default } from './src/CodyxTerminalModule';
export * from './src/CodyxTerminal.types';
