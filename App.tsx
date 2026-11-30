import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as SecureStore from 'expo-secure-store';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import CodyxTerminal from './modules/my-module';

type Tab = 'files' | 'editor' | 'preview' | 'ai' | 'source' | 'terminal' | 'plugins' | 'settings' | 'more';
type Repo = { id: number; name: string; full_name: string; private: boolean; default_branch: string };
type Plugin = { id: string; name: string; description: string; code: string; enabled: boolean };
type GitFile = { name: string; path: string; type: string; sha?: string };
type ChatMessage = { id: string; role: 'user' | 'assistant'; content: string };
type ChatConversation = { id: string; title: string; updatedAt: number; messages: ChatMessage[] };
type AgentToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
type ChatRequestMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: AgentToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

const GITHUB_OAUTH_CLIENT_ID = 'Ov23liEOawkxg4RxDfDO';
const GITHUB_DEVICE_CODE_URL = 'https://github.com/login/device/code';
const GITHUB_ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_API_URL = 'https://api.github.com';

const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_workspace_files',
      description: 'List files in the CodyX workspace. Hidden dependency folders and likely secrets are excluded.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_workspace_file',
      description: 'Read a UTF-8 text file inside the CodyX workspace.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Relative file path inside the workspace' } },
        required: ['path'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_workspace_file',
      description: 'Create or update a UTF-8 text file inside the CodyX workspace.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative file path inside the workspace' },
          content: { type: 'string', description: 'Complete new file content' },
        },
        required: ['path', 'content'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_plugin',
      description: 'Create a CodyX JavaScript text-transform plugin. New plugins are saved disabled and are never executed automatically.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short plugin name' },
          description: { type: 'string', description: 'What the plugin does' },
          code: { type: 'string', description: "JavaScript function body. It receives input and must return the transformed text." },
        },
        required: ['name', 'description', 'code'],
        additionalProperties: false,
      },
    },
  },
] as const;

const SAMPLE_HTML = `<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui;background:#09111f;color:#dfe9ff;padding:24px}
.card{max-width:680px;margin:auto;padding:24px;border:1px solid #263858;border-radius:16px;background:#111c2e}
button{background:#7c5cff;color:white;border:0;border-radius:10px;padding:12px 16px}</style></head>
<body><div class="card"><h1>CodyX</h1><p>Предпросмотр HTML работает.</p>
<button onclick="document.querySelector('p').textContent='Привет из предпросмотра!'">Запустить</button></div></body></html>`;

const DEFAULT_PLUGINS: Plugin[] = [
  { id: 'wrap-bold', name: 'Обрамить в <strong>', description: 'Обрамить выбранный текст тегом strong', enabled: true, code: `return '<strong>' + input + '</strong>';` },
  { id: 'to-upper', name: 'В верхний регистр', description: 'Преобразовать текст в верхний регистр', enabled: true, code: `return input.toUpperCase();` },
];

const RU: Record<string, string> = {
  'Saved': 'Сохранено',
  'Credentials are stored only on this device.': 'Данные хранятся только на этом устройстве.',
  'Set the CodyX backend access token in Settings.': 'Укажите токен сервера CodyX в настройках.',
  'Connect GitHub': 'Подключить GitHub',
  'Sign in with your GitHub account to browse repositories.': 'Войдите в GitHub, чтобы открыть репозитории.',
  'GitHub': 'GitHub',
  'Repository': 'Репозиторий',
  'Clone failed': 'Не удалось клонировать',
  'Workspace ready': 'Рабочая папка готова',
  'Open file': 'Открыть файл',
  'Cannot open file': 'Не удалось открыть файл',
  'Open local file': 'Открыть локальный файл',
  'Source Control': 'Контроль версий',
  'Open a GitHub file first.': 'Сначала откройте файл из GitHub.',
  'Enter a commit message.': 'Введите сообщение коммита.',
  'Committed': 'Изменения отправлены',
  'Commit failed': 'Не удалось отправить изменения',
  'Saved to workspace': 'Сохранено в рабочую папку',
  'Saved on device': 'Сохранено на устройстве',
  'Save failed': 'Не удалось сохранить',
  'Git': 'Git',
  'Clone a repository to the CodyX workspace first.': 'Сначала клонируйте репозиторий в CodyX.',
  'Done': 'Готово',
  'Git log': 'История Git',
  'Branch': 'Ветка',
  'Branch created': 'Ветка создана',
  'Create branch': 'Создать ветку',
  'Merged': 'Слияние выполнено',
  'Merge': 'Слияние',
  'AI': 'ИИ',
  'Enter a prompt.': 'Введите запрос.',
  'AI is optional': 'ИИ можно подключить отдельно',
  'Connect GitHub to browse code. To enable AI, open Settings and choose AI assistant.': 'Настройте подключение к ИИ-провайдеру в разделе «Настройки», чтобы начать диалог.',
  'No answer': 'Нет ответа',
  'No code block found in the answer.': 'В ответе не найден блок кода.',
  'Enable this plugin first.': 'Сначала включите это расширение.',
  'Plugin': 'Расширение',
  'Plugin imported': 'Расширение добавлено',
  'Plugin JSON needs name and code fields.': 'В JSON расширения нужны поля name и code.',
  'Imported plugin': 'Импортированное расширение',
  'EXPLORER': 'ПРОВОДНИК',
  'Connect your GitHub account': 'Подключить аккаунт GitHub',
  'Browse your repositories without copying access tokens.': 'Открывайте репозитории без ручного копирования токенов.',
  'Signed in as @': 'Вы вошли как @',
  'GitHub user': 'пользователь GitHub',
  'Show my repositories': 'Показать мои репозитории',
  'OPEN EDITORS': 'ОТКРЫТЫЕ ФАЙЛЫ',
  'ON THIS DEVICE': 'НА УСТРОЙСТВЕ',
  'NO FOLDER OPENED': 'ПАПКА НЕ ОТКРЫТА',
  'Filter files': 'Найти файл',
  'Open a GitHub repository to see files.': 'Подключите GitHub, чтобы увидеть репозитории.',
  'Clone to server (requires setup)': 'Клонировать на сервер (нужна настройка)',
  'AI assistant': 'ИИ-помощник',
  'Connect GitHub to browse code. AI can be set up separately whenever you are ready.': 'Подключите GitHub для работы с кодом. ИИ можно настроить позже.',
  'AI setup': 'Настроить ИИ',
  'Ask to refactor or explain the code...': 'Попросите объяснить или улучшить код…',
  'Thinking...': 'Думаю…',
  'Send to AI': 'Спросить ИИ',
  'Apply first code block': 'Применить первый блок кода',
  'Commit message': 'Сообщение коммита',
  'Describe your changes': 'Опишите изменения',
  'Commit to GitHub': 'Отправить коммит в GitHub',
  'Branch operations': 'Действия с ветками',
  'New branch name': 'Название новой ветки',
  'Create branch from current': 'Создать ветку от текущей',
  'Branch to merge into current': 'Ветка для слияния в текущую',
  'Merge branch': 'Слить ветку',
  'Refresh commit history': 'Обновить историю коммитов',
  'TERMINAL': 'ТЕРМИНАЛ',
  'Starting on-device shell…': 'Запуск локального терминала…',
  'Run local Android shell command': 'Команда локального терминала',
  'Plugins': 'Расширения',
  'Create plugin': 'Создать расширение',
  'Plugin name': 'Название расширения',
  'Run on editor': 'Запустить в редакторе',
  'Import plugin JSON': 'Импортировать расширение JSON',
  'Tools & settings': 'Инструменты и настройки',
  'Editor, files, terminal and Git are in the bottom bar.': 'Файлы, редактор, терминал и Git — на нижней панели.',
  'Preview': 'Предпросмотр',
  'Run the current HTML page': 'Запустить текущую HTML-страницу',
  'Ask for help with your code': 'Помощь с кодом',
  'Optional — configure when ready': 'Необязательно — настройте позже',
  'Manage editor add-ons': 'Управление расширениями редактора',
  'Account & settings': 'Аккаунт и настройки',
  'Connected as @': 'Подключено: @',
  'Sign out': 'Выйти',
  'Sign in once to browse repositories, including private ones. GitHub will show the requested access before you approve it; CodyX stores the session securely on this device.': 'Войдите, чтобы просматривать репозитории, включая закрытые. GitHub покажет запрашиваемые разрешения. Сеанс будет безопасно сохранён на устройстве.',
  'GitHub account': 'Аккаунт GitHub',
  'GitHub account connected': 'Аккаунт GitHub подключён',
  'Waiting for GitHub approval…': 'Ожидаем подтверждения GitHub…',
  'Continue with GitHub': 'Продолжить через GitHub',
  'Cancel sign-in': 'Отменить вход',
  'On GitHub, enter this one-time code:': 'Введите этот одноразовый код на GitHub:',
  'Advanced': 'Дополнительно',
  ': use a GitHub token instead': ': использовать токен GitHub',
  'Personal access token (optional)': 'Персональный токен (необязательно)',
  'Only if you prefer manual setup': 'Только если хотите настроить вручную',
  'Hide': 'Скрыть',
  ' (optional)': ' (необязательно)',
  'GitHub sign-in connects repositories. AI usage is separate and may require an account or API key from an AI provider.': 'Вход через GitHub открывает репозитории. Для ИИ отдельно может потребоваться аккаунт или API-ключ провайдера.',
  'AI provider API key': 'API-ключ ИИ-провайдера',
  'Optional': 'Необязательно',
  'Provider API address': 'Адрес API провайдера',
  'Model': 'Модель',
  ' remote server settings (optional)': ' настройки удалённого сервера',
  'Backend address': 'Адрес сервера',
  'Backend password': 'Пароль сервера',
  'Collaboration room': 'Комната совместной работы',
  'Save preferences': 'Сохранить настройки',
  'Import file': 'Импортировать файл',
  'Export file': 'Экспортировать файл',
  'Files': 'Файлы',
  'Code': 'Код',
  'Terminal': 'Терминал',
  'More': 'Ещё',
  'GitHub connected as @': 'GitHub подключён: @',
  'On this device': 'На устройстве',
  'workspace': 'папка',
  'local workspace': 'локальная папка',
  'GitHub API': 'GitHub API',
  'Pull': 'Получить',
  'Push': 'Отправить',
  'History': 'История',
  'This file is stored only on this device. Git is not included in the local Android shell yet.': 'Файл хранится только на устройстве. Git пока не включён в локальный терминал Android.',
  'Open a workspace file from Explorer to enable source control.': 'Откройте файл рабочей папки, чтобы использовать контроль версий.',
  'Open a repository file or clone a repository to enable Source Control.': 'Откройте файл репозитория, чтобы использовать контроль версий.',
  'GitHub sign-in needs setup': 'Требуется настройка входа в GitHub',
  'Create a GitHub OAuth App, then send me its Client ID. It is public and is not a password. Do not send the Client Secret or an access token.': 'Создайте OAuth-приложение GitHub и укажите его Client ID. Он публичный и не является паролем. Не отправляйте Client Secret или токен доступа.',
  'GitHub sign-in': 'Вход в GitHub',
  'Plugin error': 'Ошибка расширения',
  'GitHub sign-in was not completed.': 'Вход в GitHub не завершён.',
  'GitHub sign-in code expired. Please try again.': 'Срок действия кода истёк. Попробуйте ещё раз.',
  'The editor, files, terminal, and Git are on the left activity bar.': 'Файлы, редактор, терминал и Git — на нижней панели.',
  'One-time setup: create a GitHub OAuth App and share its public Client ID with me. Never share the Client Secret or an access token.': 'Первичная настройка: создайте OAuth-приложение GitHub и укажите публичный Client ID. Не отправляйте Client Secret или токен.',
  'Set up an AI provider in Settings, or check the optional remote server connection.': 'Настройте ИИ-провайдера или подключение к удалённому серверу.',
};

function t(text: string): string {
  return RU[text] ?? text;
}

function validateAgentPath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 512) throw new Error('Путь должен быть относительным и не длиннее 512 символов.');
  const path = value.replace(/\\/g, '/');
  const parts = path.split('/');
  if (
    !path ||
    path.startsWith('/') ||
    /[\u0000-\u001f]/.test(path) ||
    parts.some(part => !part || part === '.' || part === '..' || part === '.git' || part === 'node_modules') ||
    /(^|\/)(?:\.env(?:\.[^/]*)?|secrets?(?:\.[^/]*)?|[^/]+\.(?:pem|key))$/i.test(path)
  ) {
    throw new Error('Этот путь запрещён или находится за пределами рабочей папки.');
  }
  return path;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAgentToolCall(value: unknown): value is AgentToolCall {
  if (!isRecord(value) || value.type !== 'function' || typeof value.id !== 'string' || !isRecord(value.function)) return false;
  return typeof value.function.name === 'string' && typeof value.function.arguments === 'string';
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function App() {
  const [tab, setTab] = useState<Tab>('ai');
  const [code, setCode] = useState(SAMPLE_HTML);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [selectedRepo, setSelectedRepo] = useState<Repo | null>(null);
  const [files, setFiles] = useState<GitFile[]>([]);
  const [localFiles, setLocalFiles] = useState<GitFile[]>([]);
  const [localWorkspacePath, setLocalWorkspacePath] = useState('');
  const [terminalCwd, setTerminalCwd] = useState('');
  const [fileSource, setFileSource] = useState<'local' | 'github' | 'server'>('local');
  const [workspaceName, setWorkspaceName] = useState('');
  const [workspaceMode, setWorkspaceMode] = useState(false);
  const [fileSearch, setFileSearch] = useState('');
  const [branches, setBranches] = useState<{ name: string }[]>([]);
  const [selectedBranch, setSelectedBranch] = useState('');
  const [selectedFile, setSelectedFile] = useState<GitFile | null>(null);
  const [commitMessage, setCommitMessage] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [mergeBranchName, setMergeBranchName] = useState('');
  const [gitLog, setGitLog] = useState<{ sha: string; message: string; author: string }[]>([]);
  const [terminalHistory, setTerminalHistory] = useState<string[]>(['CodyX local shell', 'Type help for available commands.']);
  const [terminalInput, setTerminalInput] = useState('');
  const [githubToken, setGithubToken] = useState('');
  const [githubUsername, setGithubUsername] = useState('');
  const [githubDeviceCode, setGithubDeviceCode] = useState('');
  const [githubAuthLoading, setGithubAuthLoading] = useState(false);
  const [showManualGitHubToken, setShowManualGitHubToken] = useState(false);
  const [aiKey, setAiKey] = useState('');
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [aiBase, setAiBase] = useState('https://api.openai.com/v1');
  const [aiModel, setAiModel] = useState('gpt-4o-mini');
  const [backendUrl, setBackendUrl] = useState('http://localhost:8787');
  const [backendToken, setBackendToken] = useState('');
  const [showAdvancedServer, setShowAdvancedServer] = useState(false);
  const [collaborationRoom, setCollaborationRoom] = useState('codyx-room');
  const [prompt, setPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [agentMode, setAgentMode] = useState(true);
  const [agentProgress, setAgentProgress] = useState('');
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState('');
  const [chatHistoryVisible, setChatHistoryVisible] = useState(false);
  const [chatHistoryReady, setChatHistoryReady] = useState(false);
  const [plugins, setPlugins] = useState<Plugin[]>(DEFAULT_PLUGINS);
  const pluginsRef = useRef<Plugin[]>(plugins);
  const [newPluginName, setNewPluginName] = useState('');
  const [newPluginCode, setNewPluginCode] = useState(`return input.replace(/TODO/g, 'DONE');`);
  const [pluginOutput, setPluginOutput] = useState('');
  const pluginWebView = useRef<any>(null);
  const editorWebView = useRef<any>(null);
  const collaborationSocket = useRef<WebSocket | null>(null);
  const githubAuthCancelled = useRef(false);
  const suppressCodeBroadcast = useRef(false);
  const chatListRef = useRef<ScrollView>(null);
  const activeConversation = conversations.find(conversation => conversation.id === activeConversationId);

  useEffect(() => {
    pluginsRef.current = plugins;
  }, [plugins]);

  useEffect(() => {
    (async () => {
      const savedGithubToken = (await SecureStore.getItemAsync('githubToken')) ?? '';
      setGithubToken(savedGithubToken);
      setGithubUsername((await AsyncStorage.getItem('githubUsername')) ?? '');
      if (savedGithubToken) loadRepos(savedGithubToken);
      setAiKey((await SecureStore.getItemAsync('aiKey')) ?? '');
      setAiBase((await AsyncStorage.getItem('aiBase')) ?? 'https://api.openai.com/v1');
      setAiModel((await AsyncStorage.getItem('aiModel')) ?? 'gpt-4o-mini');
      setBackendUrl((await AsyncStorage.getItem('backendUrl')) ?? 'http://localhost:8787');
      setBackendToken((await SecureStore.getItemAsync('backendToken')) ?? '');
      setCollaborationRoom((await AsyncStorage.getItem('collaborationRoom')) ?? 'codyx-room');
      setCode((await AsyncStorage.getItem('lastCode')) ?? SAMPLE_HTML);
      const savedWorkspace = await AsyncStorage.getItem('workspaceName');
      const savedRepo = await AsyncStorage.getItem('workspaceRepo');
      if (savedWorkspace && savedRepo) {
        setWorkspaceName(savedWorkspace);
        setSelectedRepo(JSON.parse(savedRepo));
        setWorkspaceMode(true);
      }
      const storedPlugins = await AsyncStorage.getItem('plugins');
      if (storedPlugins) setPlugins(JSON.parse(storedPlugins));
    })();
  }, []);

  useEffect(() => {
    AsyncStorage.multiGet(['chatConversations', 'activeChatConversationId'])
      .then(([conversationEntry, activeEntry]) => {
        const storedConversations = conversationEntry[1] ? JSON.parse(conversationEntry[1]) as ChatConversation[] : [];
        setConversations(storedConversations);
        const storedActiveId = activeEntry[1] ?? '';
        setActiveConversationId(storedConversations.some(conversation => conversation.id === storedActiveId) ? storedActiveId : '');
        setChatHistoryReady(true);
      })
      .catch(error => {
        Alert.alert('История чатов', getErrorMessage(error));
      });
  }, []);

  useEffect(() => {
    if (!chatHistoryReady) return;
    AsyncStorage.multiSet([
      ['chatConversations', JSON.stringify(conversations)],
      ['activeChatConversationId', activeConversationId],
    ]).catch(error => Alert.alert('История чатов', getErrorMessage(error)));
  }, [conversations, activeConversationId, chatHistoryReady]);

  useEffect(() => {
    CodyxTerminal.getWorkspaceDirectory().then(async directory => {
      setLocalWorkspacePath(directory);
      setTerminalCwd(directory);
      const currentFiles = await CodyxTerminal.listFiles();
      if (!currentFiles.some(file => file.path === 'index.html')) {
        await CodyxTerminal.writeFile('index.html', SAMPLE_HTML);
      }
      setLocalFiles(await CodyxTerminal.listFiles());
    }).catch(error => {
      setTerminalHistory(history => [...history, `Local terminal unavailable: ${getErrorMessage(error)}`]);
    });
  }, []);

  useEffect(() => {
    if (!backendToken || !workspaceMode || !workspaceName) return;
    refreshWorkspaceFiles().catch(error => Alert.alert('Рабочая папка', error.message));
  }, [backendToken, workspaceMode, workspaceName]);

  useEffect(() => {
    AsyncStorage.setItem('lastCode', code);
    if (suppressCodeBroadcast.current) {
      suppressCodeBroadcast.current = false;
    } else if (collaborationSocket.current?.readyState === WebSocket.OPEN) {
      collaborationSocket.current.send(JSON.stringify({ type: 'code', value: code }));
    }
  }, [code]);

  useEffect(() => {
    if (!backendToken) return;
    const wsUrl = backendUrl.replace(/^http/, 'ws').replace(/\/$/, '') + `/collaboration?room=${encodeURIComponent(collaborationRoom)}&token=${encodeURIComponent(backendToken)}`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl);
      collaborationSocket.current = socket;
      socket.onmessage = event => {
        try {
          const message = JSON.parse(String(event.data));
          if (message.type === 'code' && typeof message.value === 'string') {
            suppressCodeBroadcast.current = true;
            setCode(message.value);
          }
        } catch {}
      };
    } catch {}
    return () => {
      socket?.close();
      collaborationSocket.current = null;
    };
  }, [backendUrl, backendToken, collaborationRoom]);

  useEffect(() => {
    editorWebView.current?.injectJavaScript(`
      if (window.__codyEditor && window.__codyEditor.getValue() !== ${JSON.stringify(code).replace(/<\/script/gi, '<\\/script')}) {
        window.__codyEditor.setValue(${JSON.stringify(code).replace(/<\/script/gi, '<\\/script')});
      }
      true;
    `);
  }, [code]);

  const editorHtml = useMemo(() => `<!doctype html><html><head>
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <link rel="stylesheet" data-name="vs/editor/editor.main" href="https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs/editor/editor.main.css">
    <style>html,body,#editor{height:100%;margin:0;background:#0b1220}</style></head><body>
    <div id="editor"></div>
    <script src="https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs/loader.js"></script>
    <script>
      require.config({paths:{vs:'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs'}});
      require(['vs/editor/editor.main'],function(){
        const initial=${JSON.stringify(code).replace(/<\/script/gi, '<\\/script')};
        const fileName=${JSON.stringify(selectedFile?.name ?? 'index.html')};
        const extension=fileName.split('.').pop();
        const languages={js:'javascript',jsx:'javascript',ts:'typescript',tsx:'typescript',py:'python',json:'json',css:'css',html:'html',md:'markdown',java:'java',c:'c',cpp:'cpp',kt:'kotlin',sh:'shell',yml:'yaml',yaml:'yaml',xml:'xml'};
        const editor=monaco.editor.create(document.getElementById('editor'),{
          value:initial,language:languages[extension]||'plaintext',theme:'vs-dark',fontSize:14,wordWrap:'on',
          minimap:{enabled:false},automaticLayout:true,tabSize:2
        });
        window.__codyEditor=editor;
        monaco.languages.registerCompletionItemProvider(['javascript','typescript','html','css','json','python'],{
          provideCompletionItems:(model,position)=>{
            const suggestions=[
              {label:'console.log',kind:monaco.languages.CompletionItemKind.Function,insertText:'console.log(value);',documentation:'Log a value'},
              {label:'fetch',kind:monaco.languages.CompletionItemKind.Function,insertText:'fetch(url).then(r => r.json()).then(data => console.log(data));',documentation:'Fetch JSON'},
              {label:'function',kind:monaco.languages.CompletionItemKind.Snippet,insertText:'function name(args) {\\n  \\n}',documentation:'Function snippet'},
              {label:'async function',kind:monaco.languages.CompletionItemKind.Snippet,insertText:'async function name(args) {\\n  \\n}',documentation:'Async function snippet'}
            ];
            return {suggestions};
          }
        });
        let timeout;
        editor.onDidChangeModelContent(()=>{clearTimeout(timeout);timeout=setTimeout(()=>window.ReactNativeWebView.postMessage(JSON.stringify({type:'code',value:editor.getValue()})),250)});
      });
    </script></body></html>`, [selectedFile?.name]);

  async function saveSecrets() {
    if (githubToken) await SecureStore.setItemAsync('githubToken', githubToken);
    else await SecureStore.deleteItemAsync('githubToken');
    if (aiKey) await SecureStore.setItemAsync('aiKey', aiKey);
    else await SecureStore.deleteItemAsync('aiKey');
    if (backendToken) await SecureStore.setItemAsync('backendToken', backendToken);
    else await SecureStore.deleteItemAsync('backendToken');
    await AsyncStorage.multiSet([['aiBase', aiBase], ['aiModel', aiModel]]);
    await AsyncStorage.multiSet([['backendUrl', backendUrl], ['collaborationRoom', collaborationRoom]]);
    Alert.alert(t('Saved'), t('Credentials are stored only on this device.'));
  }

  async function signInWithGitHub() {
    if (!GITHUB_OAUTH_CLIENT_ID) {
      Alert.alert(t('GitHub sign-in needs setup'), t('Create a GitHub OAuth App, then send me its Client ID. It is public and is not a password. Do not send the Client Secret or an access token.'));
      return;
    }

    setGithubAuthLoading(true);
    githubAuthCancelled.current = false;
    setGithubDeviceCode('');
    try {
      const deviceResponse = await fetch(GITHUB_DEVICE_CODE_URL, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `client_id=${encodeURIComponent(GITHUB_OAUTH_CLIENT_ID)}&scope=repo`,
      });
      const device = await deviceResponse.json();
      if (!deviceResponse.ok || device.error) {
        throw new Error(device.error_description || `Не удалось начать вход в GitHub (${deviceResponse.status}).`);
      }

      setGithubDeviceCode(device.user_code);
      await Linking.openURL(device.verification_uri);

      const expiresAt = Date.now() + device.expires_in * 1000;
      let intervalSeconds = device.interval;
      while (Date.now() < expiresAt) {
        await new Promise(resolve => setTimeout(resolve, intervalSeconds * 1000));
        if (githubAuthCancelled.current) return;
        const tokenResponse = await fetch(GITHUB_ACCESS_TOKEN_URL, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: [
            `client_id=${encodeURIComponent(GITHUB_OAUTH_CLIENT_ID)}`,
            `device_code=${encodeURIComponent(device.device_code)}`,
            'grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code',
          ].join('&'),
        });
        const tokenData = await tokenResponse.json();
        if (githubAuthCancelled.current) return;
        if (tokenData.access_token) {
          const userResponse = await fetch(`${GITHUB_API_URL}/user`, {
            headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: 'application/vnd.github+json' },
          });
          if (!userResponse.ok) throw new Error(`Не удалось проверить аккаунт GitHub (${userResponse.status}).`);
          const user = await userResponse.json();
          await SecureStore.setItemAsync('githubToken', tokenData.access_token);
          await AsyncStorage.setItem('githubUsername', user.login);
          setGithubToken(tokenData.access_token);
          setGithubUsername(user.login);
          setGithubDeviceCode('');
          await loadRepos(tokenData.access_token);
          return;
        }
        if (tokenData.error === 'authorization_pending') continue;
        if (tokenData.error === 'slow_down') {
          intervalSeconds += 5;
          continue;
        }
        if (tokenData.error) {
          throw new Error(tokenData.error_description || t('GitHub sign-in was not completed.'));
        }
      }
      throw new Error(t('GitHub sign-in code expired. Please try again.'));
    } catch (error) {
      setGithubDeviceCode('');
      Alert.alert(t('GitHub sign-in'), getErrorMessage(error));
    } finally {
      setGithubAuthLoading(false);
    }
  }

  async function signOutFromGitHub() {
    await SecureStore.deleteItemAsync('githubToken');
    await AsyncStorage.removeItem('githubUsername');
    setGithubToken('');
    setGithubUsername('');
    setRepos([]);
    setFiles([]);
    setBranches([]);
    setSelectedRepo(null);
    setSelectedFile(null);
    setWorkspaceMode(false);
    setWorkspaceName('');
    await AsyncStorage.multiRemove(['workspaceName', 'workspaceRepo']);
  }

  async function backendRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!backendToken) throw new Error('Укажите пароль удалённого сервера в дополнительных настройках.');
    const response = await fetch(`${backendUrl.replace(/\/$/, '')}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${backendToken}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Ошибка сервера ${response.status}`);
    return data as T;
  }

  async function loadRepos(token = githubToken) {
    if (!token) {
      Alert.alert(t('Connect GitHub'), t('Sign in with your GitHub account to browse repositories.'));
      setTab('settings');
      return;
    }
    try {
      const response = await fetch(`${GITHUB_API_URL}/user/repos?per_page=100&sort=updated`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) throw new Error(`Ошибка GitHub ${response.status}`);
      setRepos(await response.json());
    } catch (error: any) {
      Alert.alert(t('GitHub'), error.message);
    }
  }

  async function loadRepo(repo: Repo) {
    setSelectedRepo(repo);
    setSelectedBranch(repo.default_branch);
    setWorkspaceMode(false);
    setFileSource('github');
    setWorkspaceName('');
    setSelectedFile(null);
    await AsyncStorage.multiRemove(['workspaceName', 'workspaceRepo']);
    try {
      const headers = { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json' };
      const [contentsResponse, branchesResponse] = await Promise.all([
        fetch(`https://api.github.com/repos/${repo.full_name}/git/trees/${repo.default_branch}?recursive=1`, { headers }),
        fetch(`https://api.github.com/repos/${repo.full_name}/branches?per_page=100`, { headers }),
      ]);
      if (!contentsResponse.ok) throw new Error(`Ошибка GitHub ${contentsResponse.status}`);
      if (!branchesResponse.ok) throw new Error(`Ошибка GitHub ${branchesResponse.status}`);
      const tree = await contentsResponse.json();
      setFiles(tree.tree?.filter((item: any) => item.type === 'blob').map((item: any) => ({
        name: item.path.split('/').pop(),
        path: item.path,
        type: 'file',
        sha: item.sha,
      })) ?? []);
      setBranches(await branchesResponse.json());
    } catch (error: any) {
      Alert.alert(t('Repository'), error.message);
    }
  }

  async function refreshWorkspaceFiles(name = workspaceName) {
    if (!name) return;
    const result = await backendRequest<{ files: GitFile[] }>(`/api/workspaces/${encodeURIComponent(name)}/files`);
    setFiles(result.files);
    const [status, branchList] = await Promise.all([
      backendRequest<{ stdout: string }>('/api/git/action', {
        method: 'POST',
        body: JSON.stringify({ repo: name, action: 'status' }),
      }),
      backendRequest<{ stdout: string }>('/api/git/action', {
        method: 'POST',
        body: JSON.stringify({ repo: name, action: 'branch' }),
      }),
    ]);
    const branch = status.stdout.match(/^##\s+([^\s.]+)/m)?.[1];
    if (branch) setSelectedBranch(branch);
    setBranches(branchList.stdout.split('\n').map(line => line.replace(/^\*\s*/, '').trim()).filter(line => line && !line.startsWith('remotes/')).map(name => ({ name })));
  }

  async function switchBranch(branch: string) {
    if (!selectedRepo) return;
    if (workspaceMode && workspaceName) {
      try {
        await backendRequest('/api/git/action', {
          method: 'POST',
          body: JSON.stringify({ repo: workspaceName, action: 'checkout', args: [branch] }),
        });
        setSelectedBranch(branch);
        await refreshWorkspaceFiles();
      } catch (error: any) {
        Alert.alert(t('Branch'), error.message);
      }
      return;
    }
    setSelectedBranch(branch);
    try {
      const response = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/git/trees/${branch}?recursive=1`, {
        headers: { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) throw new Error(`Ошибка GitHub ${response.status}`);
      const tree = await response.json();
      setFiles(tree.tree?.filter((item: any) => item.type === 'blob').map((item: any) => ({
        name: item.path.split('/').pop(),
        path: item.path,
        type: 'file',
        sha: item.sha,
      })) ?? []);
    } catch (error: any) {
      Alert.alert(t('Branch'), error.message);
    }
  }

  async function openGitHubFile(file: GitFile) {
    if (!selectedRepo) return;
    if (workspaceMode && workspaceName) {
      try {
        const result = await backendRequest<{ content: string }>(`/api/workspaces/${encodeURIComponent(workspaceName)}/file?path=${encodeURIComponent(file.path)}`);
        setSelectedFile(file);
        setFileSource('server');
        setCode(result.content);
        setTab('editor');
      } catch (error: any) {
        Alert.alert(t('Open file'), error.message);
      }
      return;
    }
    const response = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/contents/${encodeURIComponent(file.path)}?ref=${encodeURIComponent(selectedBranch)}`, {
      headers: { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github.raw+json' },
    });
    if (!response.ok) return Alert.alert(t('Cannot open file'), `Ошибка GitHub ${response.status}`);
    setSelectedFile(file);
    setFileSource('github');
    setCode(await response.text());
    setTab('editor');
  }

  async function openLocalFile(file: GitFile) {
    try {
      const content = await CodyxTerminal.readFile(file.path);
      setSelectedFile(file);
      setFileSource('local');
      setCode(content);
      setTab('editor');
    } catch (error) {
      Alert.alert(t('Open local file'), getErrorMessage(error));
    }
  }

  async function commitToGitHub() {
    if (!selectedRepo || !selectedFile) return Alert.alert(t('Source Control'), t('Open a GitHub file first.'));
    if (!commitMessage.trim()) return Alert.alert(t('Source Control'), t('Enter a commit message.'));
    try {
      if (workspaceMode && workspaceName) {
        await backendRequest(`/api/workspaces/${encodeURIComponent(workspaceName)}/file`, {
          method: 'PUT',
          body: JSON.stringify({ path: selectedFile.path, content: code }),
        });
        const result = await backendRequest<{ stdout: string }>('/api/git/action', {
          method: 'POST',
          body: JSON.stringify({ repo: workspaceName, action: 'commit', message: commitMessage, githubToken }),
        });
        setCommitMessage('');
        await refreshWorkspaceFiles();
        Alert.alert(t('Committed'), result.stdout || 'Изменения сохранены в рабочей папке.');
        return;
      }
      const headers = { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' };
      const fileResponse = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/contents/${encodeURIComponent(selectedFile.path)}?ref=${encodeURIComponent(selectedBranch)}`, { headers });
      if (!fileResponse.ok) throw new Error(`Не удалось прочитать SHA файла: ${fileResponse.status}`);
      const remoteFile = await fileResponse.json();
      const bytes = new TextEncoder().encode(code);
      let binary = '';
      bytes.forEach(byte => { binary += String.fromCharCode(byte); });
      const response = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/contents/${encodeURIComponent(selectedFile.path)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          message: commitMessage.trim(),
          content: btoa(binary),
          sha: remoteFile.sha,
          branch: selectedBranch,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? `Ошибка GitHub ${response.status}`);
      setSelectedFile({ ...selectedFile, sha: data.content.sha });
      setCommitMessage('');
      Alert.alert(t('Committed'), `Обновлён файл ${selectedFile.path}`);
    } catch (error: any) {
      Alert.alert(t('Commit failed'), error.message);
    }
  }

  async function saveWorkspaceFile() {
    try {
      const path = selectedFile?.path ?? 'index.html';
      if (workspaceMode && workspaceName && fileSource === 'server') {
        await backendRequest(`/api/workspaces/${encodeURIComponent(workspaceName)}/file`, {
          method: 'PUT',
          body: JSON.stringify({ path, content: code }),
        });
      } else {
        await CodyxTerminal.writeFile(path, code);
        setLocalFiles(await CodyxTerminal.listFiles());
      }
      Alert.alert(fileSource === 'server' ? t('Saved to workspace') : t('Saved on device'), path);
    } catch (error: any) {
      Alert.alert(t('Save failed'), error.message);
    }
  }

  async function runWorkspaceGit(action: 'pull' | 'push' | 'log') {
    if (!workspaceName) return Alert.alert(t('Git'), t('Clone a repository to the CodyX workspace first.'));
    try {
      const result = await backendRequest<{ stdout: string }>('/api/git/action', {
        method: 'POST',
        body: JSON.stringify({ repo: workspaceName, action, githubToken }),
      });
      if (action === 'log') {
        setGitLog(result.stdout.split('\n').filter(Boolean).map(line => {
          const [sha, ...message] = line.trim().split(/\s+/);
          return { sha, message: message.join(' '), author: '' };
        }));
      }
      await refreshWorkspaceFiles();
      Alert.alert(`Git: ${action === 'pull' ? 'получение' : action === 'push' ? 'отправка' : 'история'}`, result.stdout || t('Done'));
    } catch (error: any) {
      Alert.alert(`Ошибка Git ${action}`, error.message);
    }
  }

  async function loadGitLog() {
    if (!selectedRepo) return;
    if (workspaceMode && workspaceName) {
      await runWorkspaceGit('log');
      return;
    }
    try {
      const response = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/commits?sha=${encodeURIComponent(selectedBranch)}&per_page=30`, {
        headers: { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) throw new Error(`Ошибка GitHub ${response.status}`);
      const data = await response.json();
      setGitLog(data.map((commit: any) => ({
        sha: commit.sha.slice(0, 7),
        message: commit.commit.message,
        author: commit.commit.author?.name ?? 'Unknown',
      })));
    } catch (error: any) {
      Alert.alert(t('Git log'), error.message);
    }
  }

  async function createBranch() {
    if (!selectedRepo || !newBranchName.trim()) return;
    try {
      if (workspaceMode && workspaceName) {
        await backendRequest('/api/git/action', {
          method: 'POST',
          body: JSON.stringify({ repo: workspaceName, action: 'createBranch', args: [newBranchName.trim()] }),
        });
        const branch = newBranchName.trim();
        setNewBranchName('');
        await refreshWorkspaceFiles();
        Alert.alert(t('Branch created'), branch);
        return;
      }
      const headers = { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' };
      const branchResponse = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/git/ref/heads/${encodeURIComponent(selectedBranch)}`, { headers });
      if (!branchResponse.ok) throw new Error(`Не удалось найти ветку: ${branchResponse.status}`);
      const branch = await branchResponse.json();
      const response = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/git/refs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ref: `refs/heads/${newBranchName.trim()}`, sha: branch.object.sha }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? `Ошибка GitHub ${response.status}`);
      setBranches(current => [...current, { name: newBranchName.trim() }]);
      setSelectedBranch(newBranchName.trim());
      setNewBranchName('');
      Alert.alert(t('Branch created'), data.ref);
    } catch (error: any) {
      Alert.alert(t('Create branch'), error.message);
    }
  }

  async function mergeBranch(headOverride?: string) {
    const head = (headOverride ?? mergeBranchName).trim();
    if (!selectedRepo || !head) return;
    try {
      if (workspaceMode && workspaceName) {
        const result = await backendRequest<{ stdout: string }>('/api/git/action', {
          method: 'POST',
          body: JSON.stringify({ repo: workspaceName, action: 'merge', args: [head] }),
        });
        setMergeBranchName('');
        await refreshWorkspaceFiles();
        Alert.alert(t('Merged'), result.stdout || `Ветка ${head} слита`);
        return;
      }
      const response = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/merges`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ base: selectedBranch, head }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? `Ошибка слияния ${response.status}`);
      setMergeBranchName('');
      await loadGitLog();
      Alert.alert(t('Merged'), data.sha ? `Создан коммит слияния ${data.sha.slice(0, 7)}` : 'Слияние выполнено');
    } catch (error: any) {
      Alert.alert(t('Merge'), error.message);
    }
  }

  function startNewChat() {
    const id = `chat-${Date.now()}`;
    setConversations(current => [{ id, title: 'Новый чат', updatedAt: Date.now(), messages: [] }, ...current]);
    setActiveConversationId(id);
    setChatHistoryVisible(false);
    setPrompt('');
    setTab('ai');
  }

  function openConversation(conversationId: string) {
    setActiveConversationId(conversationId);
    setChatHistoryVisible(false);
    setTab('ai');
  }

  async function executeAgentTool(call: AgentToolCall): Promise<unknown> {
    let parsedArguments: unknown;
    try {
      parsedArguments = JSON.parse(call.function.arguments);
    } catch {
      throw new Error('ИИ передал аргументы инструмента в неверном формате.');
    }
    if (!isRecord(parsedArguments)) throw new Error('Аргументы инструмента должны быть объектом.');
    const args = parsedArguments;

    switch (call.function.name) {
      case 'list_workspace_files': {
        setAgentProgress('Просматриваю файлы рабочей папки…');
        const allFiles = workspaceMode && workspaceName
          ? (await backendRequest<{ files: GitFile[] }>(`/api/workspaces/${encodeURIComponent(workspaceName)}/files`)).files
          : fileSource === 'github' && selectedRepo
            ? files
            : await CodyxTerminal.listFiles();
        const visibleFiles = allFiles
          .filter(file => {
            try {
              validateAgentPath(file.path);
              return true;
            } catch {
              return false;
            }
          })
          .map(file => file.path);
        return { workspace: workspaceMode ? workspaceName : 'CodyX на устройстве', total: visibleFiles.length, files: visibleFiles.slice(0, 200) };
      }
      case 'read_workspace_file': {
        const path = validateAgentPath(args.path);
        setAgentProgress(`Читаю ${path}…`);
        let content: string;
        if (workspaceMode && workspaceName) {
          content = (await backendRequest<{ content: string }>(`/api/workspaces/${encodeURIComponent(workspaceName)}/file?path=${encodeURIComponent(path)}`)).content;
        } else if (fileSource === 'github' && selectedRepo) {
          const encodedPath = path.split('/').map(encodeURIComponent).join('/');
          const response = await fetch(`${GITHUB_API_URL}/repos/${selectedRepo.full_name}/contents/${encodedPath}?ref=${encodeURIComponent(selectedBranch)}`, {
            headers: { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github.raw+json' },
          });
          if (!response.ok) throw new Error(`Не удалось прочитать файл GitHub (${response.status}).`);
          content = await response.text();
        } else {
          content = await CodyxTerminal.readFile(path);
        }
        const maxCharacters = 30_000;
        return { path, content: content.slice(0, maxCharacters), truncated: content.length > maxCharacters };
      }
      case 'write_workspace_file': {
        const path = validateAgentPath(args.path);
        if (typeof args.content !== 'string' || args.content.length > 500_000 || new TextEncoder().encode(args.content).length > 1_500_000) {
          throw new Error('Содержимое должно быть текстом размером не более 1,5 МБ.');
        }
        setAgentProgress(`Сохраняю ${path}…`);
        if (workspaceMode && workspaceName) {
          await backendRequest(`/api/workspaces/${encodeURIComponent(workspaceName)}/file`, {
            method: 'PUT',
            body: JSON.stringify({ path, content: args.content }),
          });
          await refreshWorkspaceFiles();
          if (selectedFile?.path === path) setCode(args.content);
        } else if (fileSource === 'github' && selectedRepo) {
          if (selectedFile?.path !== path) {
            throw new Error('В режиме прямого просмотра GitHub можно менять только открытый файл. Для изменений нескольких файлов открой локальную или серверную рабочую копию.');
          }
          setCode(args.content);
          return { ok: true, path, workspace: 'Открытый файл GitHub', note: 'Изменение находится в редакторе и ещё не отправлено. Пользователь должен проверить и отправить его через Source Control.' };
        } else {
          await CodyxTerminal.writeFile(path, args.content);
          setLocalFiles(await CodyxTerminal.listFiles());
          if (fileSource === 'local' && selectedFile?.path === path) setCode(args.content);
        }
        return { ok: true, path, workspace: workspaceMode ? workspaceName : 'CodyX на устройстве' };
      }
      case 'create_plugin': {
        const name = typeof args.name === 'string' ? args.name.trim() : '';
        const description = typeof args.description === 'string' ? args.description.trim() : '';
        const code = typeof args.code === 'string' ? args.code : '';
        if (!name || name.length > 60 || !description || description.length > 200 || !code.trim() || code.length > 5_000) {
          throw new Error('Нужны название (до 60 символов), описание (до 200 символов) и код (до 5000 символов).');
        }
        const plugin: Plugin = {
          id: `agent-plugin-${Date.now()}-${pluginsRef.current.length}`,
          name,
          description,
          code,
          enabled: false,
        };
        const nextPlugins = [...pluginsRef.current, plugin];
        pluginsRef.current = nextPlugins;
        setPlugins(nextPlugins);
        await AsyncStorage.setItem('plugins', JSON.stringify(nextPlugins));
        setAgentProgress(`Создал расширение «${name}»; оно сохранено выключенным.`);
        return { ok: true, name, enabled: false, note: 'Пользователь может включить и запустить расширение вручную в разделе «Ещё» → «Расширения».' };
      }
      default:
        throw new Error(`Инструмент «${call.function.name}» не разрешён.`);
    }
  }

  async function askAI() {
    const userPrompt = prompt.trim();
    if (!userPrompt || aiLoading) return;
    if (!aiKey && !backendToken) {
      Alert.alert(t('AI is optional'), t('Connect GitHub to browse code. To enable AI, open Settings and choose AI assistant.'), [
        { text: 'Отмена', style: 'cancel' },
        { text: 'Настройки', onPress: () => setTab('settings') },
      ]);
      return;
    }

    const conversationId = activeConversationId || `chat-${Date.now()}`;
    const existingConversation = conversations.find(conversation => conversation.id === conversationId);
    const userMessage: ChatMessage = { id: `message-${Date.now()}`, role: 'user', content: userPrompt };
    const priorMessages = existingConversation?.messages ?? [];
    const conversation: ChatConversation = existingConversation ?? {
      id: conversationId,
      title: userPrompt.slice(0, 48),
      updatedAt: Date.now(),
      messages: [],
    };
    setActiveConversationId(conversationId);
    setChatHistoryVisible(false);
    setPrompt('');
    setConversations(current => [
      { ...conversation, title: conversation.messages.length ? conversation.title : userPrompt.slice(0, 48), updatedAt: Date.now(), messages: [...conversation.messages, userMessage] },
      ...current.filter(item => item.id !== conversationId),
    ]);

    setAiLoading(true);
    setAgentProgress(agentMode ? 'Планирую работу…' : 'Жду ответ…');
    const completedActions: string[] = [];
    try {
      const requestUserContent = `${userPrompt}\n\nТекущий код редактора (${selectedFile?.name ?? 'index.html'}):\n${code}`;
      const systemContent = agentMode
        ? `Ты — агент программирования CodyX. Отвечай на языке пользователя и используй историю диалога. Доступны инструменты списка и чтения файлов, записи в рабочую папку CodyX и создания расширений. ${fileSource === 'github' && selectedRepo && !workspaceMode ? 'В прямом режиме GitHub можно читать репозиторий, но менять только открытый файл; изменения остаются в редакторе и не коммитятся.' : 'Изменяй только файлы выбранной рабочей папки.'} Сначала изучай файлы, затем вноси только необходимые изменения. Не утверждай, что выполнил действие, если инструмент его не подтвердил. Не запускай команды оболочки, не скачивай и не исполняй сторонний код. Созданные расширения сохраняются выключенными и не запускаются автоматически.`
        : 'Ты — помощник по программированию. Отвечай на языке пользователя и используй историю диалога. Текущий код редактора приложен к последнему сообщению.';
      const requestMessages: ChatRequestMessage[] = [{ role: 'system', content: systemContent }];
      priorMessages.forEach(message => requestMessages.push({ role: message.role, content: message.content }));
      requestMessages.push({ role: 'user', content: requestUserContent });
      let answer = '';
      let toolCallsUsed = 0;
      const maxAgentRounds = 6;

      for (let round = 0; round < (agentMode ? maxAgentRounds : 1); round += 1) {
        const requestBody = JSON.stringify({
          model: aiModel,
          messages: requestMessages,
          ...(agentMode ? { tools: AGENT_TOOLS, tool_choice: 'auto' } : {}),
        });
        let response = await fetch(`${backendUrl.replace(/\/$/, '')}/api/ai/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${backendToken}` },
          body: requestBody,
        }).catch(() => null);

        if (!response) {
          if (!aiKey) throw new Error('Не удалось подключиться к серверу CodyX. Настройте ИИ-провайдера или проверьте адрес сервера.');
          response = await fetch(`${aiBase.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aiKey}` },
            body: requestBody,
          });
        }
        const data = await response.json();
        if (!response.ok) throw new Error(data.error?.message ?? `Ошибка ИИ ${response.status}`);
        const assistantMessage = data.choices?.[0]?.message;
        if (!assistantMessage) throw new Error('ИИ вернул ответ в неподдерживаемом формате.');
        const rawToolCalls: unknown = assistantMessage.tool_calls;
        if (rawToolCalls != null && !Array.isArray(rawToolCalls)) throw new Error('ИИ вернул некорректный список инструментов.');
        const toolCalls = agentMode && Array.isArray(rawToolCalls) ? rawToolCalls.filter(isAgentToolCall) : [];
        if (Array.isArray(rawToolCalls) && toolCalls.length !== rawToolCalls.length) {
          throw new Error('ИИ вернул некорректный вызов инструмента.');
        }

        if (!toolCalls.length) {
          if (typeof assistantMessage.content !== 'string' || !assistantMessage.content.trim()) {
            throw new Error('ИИ вернул пустой ответ.');
          }
          answer = assistantMessage.content;
          break;
        }

        if (toolCallsUsed + toolCalls.length > 12) throw new Error('Достигнут лимит действий агента за один запрос.');
        toolCallsUsed += toolCalls.length;
        requestMessages.push({
          role: 'assistant',
          content: typeof assistantMessage.content === 'string' ? assistantMessage.content : null,
          tool_calls: toolCalls,
        });

        for (const call of toolCalls) {
          let result: unknown;
          try {
            result = await executeAgentTool(call);
          } catch (error) {
            result = { error: getErrorMessage(error) };
          }
          if (
            (call.function.name === 'write_workspace_file' || call.function.name === 'create_plugin') &&
            isRecord(result) &&
            result.ok === true
          ) {
            completedActions.push(call.function.name === 'write_workspace_file'
              ? result.workspace === 'Открытый файл GitHub'
                ? `Изменён буфер ${String(result.path)}; GitHub-коммит не отправлен`
                : `Сохранён файл: ${String(result.path)}`
              : `Создано выключенное расширение: ${String(result.name)}`);
          }
          requestMessages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
        }
      }

      if (!answer) throw new Error(`Агент не завершил задачу за ${maxAgentRounds} шагов. Уточните запрос или разделите его на части.`);
      setConversations(current => current.map(item => item.id === conversationId
        ? { ...item, updatedAt: Date.now(), messages: [...item.messages, { id: `message-${Date.now()}`, role: 'assistant', content: answer }] }
        : item));
    } catch (error: any) {
      if (completedActions.length) {
        const failureMessage = `Агент остановлен: ${getErrorMessage(error)}\n\nУспешно выполнено до остановки:\n${completedActions.map(action => `• ${action}`).join('\n')}`;
        setConversations(current => current.map(item => item.id === conversationId
          ? { ...item, updatedAt: Date.now(), messages: [...item.messages, { id: `message-${Date.now()}`, role: 'assistant', content: failureMessage }] }
          : item));
      }
      Alert.alert(t('AI'), error.message);
    } finally {
      setAiLoading(false);
      setAgentProgress('');
    }
  }

  function applyAIAnswer(answer: string) {
    const match = answer.match(/```(?:[\w+-]*)?\n([\s\S]*?)\n```/);
    if (!match) return Alert.alert(t('AI'), t('No code block found in the answer.'));
    setCode(match[1]);
    setTab('editor');
  }

  async function saveFile() {
    const path = `${FileSystem.documentDirectory ?? ''}mobile-ide-output.html`;
    await FileSystem.writeAsStringAsync(path, code);
    await Sharing.shareAsync(path);
  }

  async function importFile() {
    const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
    if (result.canceled || !result.assets[0]) return;
    setCode(await FileSystem.readAsStringAsync(result.assets[0].uri));
  }

  function runPlugin(plugin: Plugin) {
    if (!plugin.enabled) return Alert.alert(t('Plugin'), t('Enable this plugin first.'));
    pluginWebView.current?.injectJavaScript(`
      (function(){
        try {
          const input=${JSON.stringify(code)};
          const fn=new Function('input', ${JSON.stringify(plugin.code)});
          window.ReactNativeWebView.postMessage(JSON.stringify({type:'plugin',value:fn(input)}));
        } catch (error) {
          window.ReactNativeWebView.postMessage(JSON.stringify({type:'pluginError',value:error.message}));
        }
      })(); true;
    `);
  }

  async function addPlugin() {
    if (!newPluginName.trim()) return;
    const next = [...plugins, { id: `plugin-${Date.now()}`, name: newPluginName.trim(), description: 'Custom JavaScript plugin', code: newPluginCode, enabled: true }];
    setPlugins(next);
    await AsyncStorage.setItem('plugins', JSON.stringify(next));
    setNewPluginName('');
  }

  async function importPlugin() {
    const result = await DocumentPicker.getDocumentAsync({ type: 'application/json', copyToCacheDirectory: true });
    if (result.canceled || !result.assets[0]) return;
    try {
      const source = await FileSystem.readAsStringAsync(result.assets[0].uri);
      const parsed = JSON.parse(source);
      if (typeof parsed.code !== 'string' || typeof parsed.name !== 'string') throw new Error(t('Plugin JSON needs name and code fields.'));
      const next = [...plugins, { id: parsed.id || `plugin-${Date.now()}`, name: parsed.name, description: parsed.description || t('Imported plugin'), code: parsed.code, enabled: true }];
      setPlugins(next);
      await AsyncStorage.setItem('plugins', JSON.stringify(next));
      Alert.alert(t('Plugin imported'), parsed.name);
    } catch (error: any) {
      Alert.alert('Импорт расширения', error.message);
    }
  }

  async function togglePlugin(id: string) {
    const next = plugins.map(plugin => plugin.id === id ? { ...plugin, enabled: !plugin.enabled } : plugin);
    setPlugins(next);
    await AsyncStorage.setItem('plugins', JSON.stringify(next));
  }

  async function runTerminalCommand() {
    const command = terminalInput.trim();
    if (!command) return;
    if (command === 'clear') {
      setTerminalHistory([]);
      setTerminalInput('');
      return;
    }

    setTerminalInput('');
    setTerminalHistory(history => [...history, `$ ${command}`]);

    if (command === 'help') {
      setTerminalHistory(history => [...history, 'Локальный терминал Android открыт в папке CodyX.', 'Команды: ls, pwd, cat, mkdir, cp, mv, rm, grep, find, toybox (доступность зависит от Android).', 'Node.js, npm и Git не установлены. Полноэкранные интерактивные программы не поддерживаются.']);
      return;
    }
    if (command === 'pwd') {
      setTerminalHistory(history => [...history, terminalCwd || localWorkspacePath || 'Запуск локальной папки…']);
      return;
    }

    const cdMatch = command.match(/^cd(?:\s+(.*))?$/);
    if (cdMatch) {
      try {
        const requested = (cdMatch[1] || localWorkspacePath).replace(/^["']|["']$/g, '');
        const combined = requested.startsWith('/') ? requested : `${terminalCwd}/${requested}`;
        const parts: string[] = [];
        combined.split('/').forEach(part => {
          if (!part || part === '.') return;
          if (part === '..') parts.pop();
          else parts.push(part);
        });
        const target = `/${parts.join('/')}`;
        if (target !== localWorkspacePath && !target.startsWith(`${localWorkspacePath}/`)) throw new Error('Доступ разрешён только внутри папки CodyX.');
        const result = await CodyxTerminal.runCommand(`test -d '${target.replace(/'/g, "'\\''")}'`, terminalCwd || localWorkspacePath);
        if (result.exitCode !== 0) throw new Error('Папка не найдена.');
        setTerminalCwd(target);
        setTerminalHistory(history => [...history, target]);
      } catch (error) {
        setTerminalHistory(history => [...history, getErrorMessage(error)]);
      }
      return;
    }

    try {
      const result = await CodyxTerminal.runCommand(command, terminalCwd || localWorkspacePath);
      const output = result.output.trimEnd();
      const status = result.timedOut ? 'время выполнения команды истекло' : result.exitCode !== 0 ? `код завершения ${result.exitCode}` : '';
      setTerminalHistory(history => [...history, output, ...(status ? [status] : [])].filter(Boolean));
    } catch (error) {
      setTerminalHistory(history => [...history, getErrorMessage(error)]);
    }
  }

  function onWebMessage(event: any) {
    try {
      const message = JSON.parse(event.nativeEvent.data);
      if (message.type === 'code') setCode(message.value);
      if (message.type === 'plugin') setPluginOutput(String(message.value));
      if (message.type === 'pluginError') Alert.alert(t('Plugin error'), message.value);
    } catch {}
  }

  function ActivityButton({ id, label }: { id: Tab; label: string }) {
    const icons: Record<Tab, string> = {
      files: '▤', editor: '</>', preview: '◉', ai: '✦',
      source: '⑂', terminal: '>_', plugins: '▧', settings: '⚙', more: '•••',
    };
    const compactLabels: Record<Tab, string> = {
      files: 'Файлы', editor: 'Код', preview: 'Обзор', ai: 'ИИ',
      source: 'Git', terminal: 'Терм.', plugins: 'Модули', settings: 'Настр.', more: 'Ещё',
    };
    return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: tab === id }} onPress={() => {
      if (id === 'files' && githubToken) loadRepos();
      setTab(id);
    }} style={[styles.activityButton, tab === id && styles.activityButtonActive]}>
      <Text style={[styles.activityIcon, tab === id && styles.activityIconActive]}>{icons[id]}</Text>
      <Text numberOfLines={1} style={[styles.activityLabel, tab === id && styles.activityIconActive]}>{compactLabels[id]}</Text>
    </Pressable>;
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <View style={styles.header}>
        <Pressable style={styles.headerMenu} accessibilityRole="button" accessibilityLabel="История чатов" onPress={() => {
          if (tab !== 'ai') {
            setTab('ai');
            setChatHistoryVisible(true);
          } else {
            setChatHistoryVisible(value => !value);
          }
        }}><Text style={styles.headerMenuText}>☰</Text></Pressable>
        <View style={styles.headerTitle}>
          <Text style={styles.logo}>CodyX</Text>
          <Text numberOfLines={1} style={styles.workspaceName}>{tab === 'ai' ? activeConversation?.title ?? 'Новый чат' : selectedRepo?.name ?? (githubUsername ? `@${githubUsername}` : t('On this device'))}</Text>
        </View>
        <Pressable style={styles.headerAction} accessibilityRole="button" accessibilityLabel="Новый чат" onPress={startNewChat}><Text style={styles.headerActionText}>＋</Text></Pressable>
        <Pressable style={styles.headerAction} accessibilityRole="button" accessibilityLabel="Другие инструменты" onPress={() => setTab('more')}><Text style={styles.headerActionText}>•••</Text></Pressable>
      </View>
      <View style={styles.workbench}>
        <View style={styles.workbenchMain}>
        {tab === 'editor' && <>
          <View style={styles.editorTabs}>
            <View style={styles.editorFileTab}><Text style={styles.fileTypeIcon}>{(selectedFile?.name ?? 'index.html').endsWith('.html') ? '◇' : '▤'}</Text><Text numberOfLines={1} style={styles.editorFileName}>{selectedFile?.name ?? 'index.html'}</Text><Text style={styles.editorDirty}>●</Text></View>
            <Pressable style={styles.editorTabAction} onPress={saveWorkspaceFile}><Text style={styles.editorTabActionText}>▣</Text></Pressable>
            <Pressable style={styles.editorTabAction} onPress={() => setTab('source')}><Text style={styles.editorTabActionText}>⑂</Text></Pressable>
          </View>
          {selectedFile?.path ? <View style={styles.breadcrumb}><Text numberOfLines={1} style={styles.breadcrumbText}>{selectedRepo?.name ?? t('workspace')}  ›  {selectedFile.path.replaceAll('/', '  ›  ')}</Text></View> : null}
          <WebView ref={editorWebView} source={{ html: editorHtml }} onMessage={onWebMessage} style={styles.fill} originWhitelist={['*']} />
        </>}
        {tab === 'preview' && <WebView source={{ html: code }} style={styles.fill} originWhitelist={['*']} />}
        {tab === 'files' && <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
          <View style={styles.explorerHeading}><Text style={styles.explorerTitle}>{t('EXPLORER')}</Text><Text style={styles.explorerActions}>···</Text></View>
          {!githubToken ? <View style={styles.card}>
            <Text style={styles.cardTitle}>{t('Connect your GitHub account')}</Text>
            <Text style={styles.muted}>{t('Browse your repositories without copying access tokens.')}</Text>
            <Pressable style={styles.primary} onPress={() => setTab('settings')}><Text style={styles.primaryText}>{t('Connect GitHub')}</Text></Pressable>
          </View> : <View style={styles.card}>
            <Text style={styles.cardTitle}>{t('Signed in as @')}{githubUsername || t('GitHub user')}</Text>
            <Pressable style={styles.primary} onPress={() => { loadRepos(); }}><Text style={styles.primaryText}>{t('Show my repositories')}</Text></Pressable>
          </View>}
          <View style={styles.sectionHeading}><Text style={styles.sectionChevron}>⌄</Text><Text style={styles.sectionHeadingText}>{t('OPEN EDITORS')}</Text></View>
          <Pressable style={styles.openEditorRow} onPress={() => setTab('editor')}><Text style={styles.fileTypeIcon}>◇</Text><Text style={styles.fileName}>{selectedFile?.name ?? 'index.html'}</Text></Pressable>
          <View style={styles.sectionHeading}><Text style={styles.sectionChevron}>⌄</Text><Text style={styles.sectionHeadingText}>{t('ON THIS DEVICE')}</Text></View>
          {localFiles.filter(file => file.path.toLowerCase().includes(fileSearch.toLowerCase())).map(file => <Pressable key={`local-${file.path}`} style={styles.fileRow} onPress={() => openLocalFile(file)}>
            <Text style={styles.fileTypeIcon}>◇</Text><Text numberOfLines={1} style={styles.fileName}>{file.path}</Text>
          </Pressable>)}
          <View style={styles.sectionHeading}><Text style={styles.sectionChevron}>⌄</Text><Text style={styles.sectionHeadingText}>{workspaceName || selectedRepo?.name || t('NO FOLDER OPENED')}</Text><Pressable onPress={() => { loadRepos(); }}><Text style={styles.explorerActions}>↻</Text></Pressable></View>
          <TextInput style={styles.fileSearch} value={fileSearch} onChangeText={setFileSearch} placeholder={t('Filter files')} placeholderTextColor="#858585" autoCapitalize="none" autoCorrect={false} />
          {!selectedRepo && <Text style={styles.emptyExplorer}>{t('Open a GitHub repository to see files.')}</Text>}
          {repos.map(repo => <Pressable key={repo.id} style={styles.repoRow} onPress={() => loadRepo(repo)}>
            <Text style={styles.repoIcon}>◉</Text><Text numberOfLines={1} style={styles.fileName}>{repo.full_name}</Text>
          </Pressable>)}
          {selectedRepo && <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.branchStrip}>
              {branches.map(branch => <Pressable key={branch.name} onPress={() => switchBranch(branch.name)} style={[styles.branchChip, selectedBranch === branch.name && styles.activeBranchChip]}>
                <Text style={[styles.branchText, selectedBranch === branch.name && styles.activeBranchText]}>{branch.name}</Text>
              </Pressable>)}
            </ScrollView>
            {files.filter(file => file.path.toLowerCase().includes(fileSearch.toLowerCase())).map(file => {
              const depth = file.path.split('/').length - 1;
              const extension = file.name.split('.').pop()?.toLowerCase();
              const icon = extension === 'js' || extension === 'jsx' ? '◉' : extension === 'ts' || extension === 'tsx' ? '◉' : extension === 'json' ? '{}' : extension === 'css' ? '#' : extension === 'md' ? 'M' : '◇';
              return <Pressable key={file.sha || file.path} style={[styles.fileRow, { paddingLeft: 12 + depth * 14 }]} onPress={() => openGitHubFile(file)}>
                <Text style={[styles.fileTypeIcon, { color: extension === 'js' ? '#e5c07b' : extension === 'ts' ? '#519aba' : '#858585' }]}>{icon}</Text>
                <Text numberOfLines={1} style={styles.fileName}>{file.name}</Text>
              </Pressable>;
            })}
          </>}
        </ScrollView>}
        {tab === 'ai' && <KeyboardAvoidingView style={styles.chatScreen} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          {chatHistoryVisible ? <ScrollView style={styles.chatHistory} contentContainerStyle={styles.chatHistoryContent}>
            <Pressable style={styles.newChatButton} onPress={startNewChat}>
              <Text style={styles.newChatButtonText}>＋  Новый чат</Text>
            </Pressable>
            <Text style={styles.historySectionTitle}>Недавние</Text>
            {conversations.filter(conversation => conversation.messages.length > 0).map(conversation => (
              <Pressable key={conversation.id} style={[styles.historyRow, conversation.id === activeConversationId && styles.historyRowActive]} onPress={() => openConversation(conversation.id)}>
                <Text numberOfLines={1} style={styles.historyTitle}>{conversation.title}</Text>
                <Text numberOfLines={1} style={styles.historyPreview}>{conversation.messages[conversation.messages.length - 1]?.content}</Text>
              </Pressable>
            ))}
            {!conversations.some(conversation => conversation.messages.length > 0) ? <Text style={styles.chatMuted}>История появится после первого диалога.</Text> : null}
          </ScrollView> : <>
            <ScrollView
              ref={chatListRef}
              style={styles.chatMessagesScroll}
              contentContainerStyle={styles.chatMessages}
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={() => chatListRef.current?.scrollToEnd({ animated: true })}
            >
              {activeConversation?.messages.length ? activeConversation.messages.map(message => (
                <View key={message.id} style={[styles.messageRow, message.role === 'user' ? styles.userMessageRow : styles.assistantMessageRow]}>
                  <View style={[styles.messageBubble, message.role === 'user' ? styles.userMessageBubble : styles.assistantMessageBubble]}>
                    <Text selectable style={styles.messageText}>{message.content}</Text>
                    {message.role === 'assistant' && /```(?:[\w+-]*)?\n[\s\S]*?\n```/.test(message.content) ? (
                      <Pressable style={styles.applyCodeButton} onPress={() => applyAIAnswer(message.content)}>
                        <Text style={styles.applyCodeButtonText}>Применить код в редакторе</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              )) : <View style={styles.chatWelcome}>
                <Text style={styles.chatWelcomeTitle}>Чем займёмся?</Text>
                <Text style={styles.chatWelcomeSubtitle}>Задай вопрос по коду — CodyX добавит открытый файл в контекст.</Text>
                <View style={styles.suggestionList}>
                  {['Объясни открытый файл', 'Найди возможные ошибки', 'Помоги изменить код'].map(suggestion => (
                    <Pressable key={suggestion} style={styles.suggestionChip} onPress={() => setPrompt(suggestion)}>
                      <Text style={styles.suggestionText}>{suggestion}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>}
              {aiLoading ? <View style={[styles.messageRow, styles.assistantMessageRow]}><View style={[styles.messageBubble, styles.assistantMessageBubble]}><Text style={styles.chatMuted}>{agentProgress || 'Думаю…'}</Text></View></View> : null}
            </ScrollView>
            <View style={styles.chatComposerArea}>
              {!aiKey && !backendToken ? <Pressable style={styles.aiSetupNotice} onPress={() => setTab('settings')}>
                <Text style={styles.aiSetupNoticeText}>Подключи ИИ-провайдера в настройках, чтобы начать диалог</Text>
                <Text style={styles.aiSetupArrow}>›</Text>
              </Pressable> : null}
              <View style={styles.contextRow}>
                <Pressable style={styles.contextChip} accessibilityRole="button" accessibilityLabel="Открыть файл редактора" onPress={() => setTab('editor')}>
                  <Text style={styles.contextChipText}>◇  {selectedFile?.name ?? 'index.html'}</Text>
                </Pressable>
                <Pressable
                  style={[styles.agentModeChip, agentMode && styles.agentModeChipActive]}
                  accessibilityRole="button"
                  accessibilityLabel="Переключить режим агента"
                  accessibilityState={{ selected: agentMode, disabled: aiLoading }}
                  disabled={aiLoading}
                  onPress={() => setAgentMode(value => !value)}
                >
                  <Text style={[styles.agentModeChipText, agentMode && styles.agentModeChipTextActive]}>{agentMode ? 'Агент · Вкл.' : 'Агент · Выкл.'}</Text>
                </Pressable>
                {selectedRepo ? <Text numberOfLines={1} style={styles.contextRepo}>{selectedRepo.name}</Text> : null}
              </View>
              <View style={styles.chatComposer}>
                <TextInput
                  style={styles.chatInput}
                  value={prompt}
                  onChangeText={setPrompt}
                  multiline
                  maxLength={12000}
                  placeholder="Напиши сообщение…"
                  placeholderTextColor="#939393"
                  editable={!aiLoading}
                  accessibilityLabel="Сообщение для ИИ"
                />
                <View style={styles.composerActions}>
                  <Text numberOfLines={2} style={styles.composerHint}>
                    {agentMode
                      ? workspaceMode ? 'Агент работает в рабочей копии сервера' : fileSource === 'github' && selectedRepo ? 'GitHub: меняется открытый файл, коммит вручную' : 'Агент работает в папке CodyX на устройстве'
                      : 'Код редактора приложен к запросу'}
                  </Text>
                  <Pressable
                    style={[styles.sendButton, (!prompt.trim() || aiLoading) && styles.sendButtonDisabled]}
                    accessibilityRole="button"
                    accessibilityLabel="Отправить сообщение"
                    accessibilityState={{ disabled: !prompt.trim() || aiLoading }}
                    disabled={!prompt.trim() || aiLoading}
                    onPress={askAI}
                  >
                    <Text style={styles.sendButtonText}>{aiLoading ? '…' : '↑'}</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </>}
        </KeyboardAvoidingView>}
        {tab === 'source' && <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
          <Text style={styles.title}>{t('Source Control')}</Text>
          {selectedRepo && selectedFile && fileSource !== 'local' ? <>
            <View style={styles.card}><Text style={styles.cardTitle}>{selectedFile.path}</Text><Text style={styles.muted}>{selectedRepo.full_name} · {selectedBranch}{workspaceMode ? ` · ${t('local workspace')}` : ` · ${t('GitHub API')}`}</Text></View>
            {workspaceMode && <View style={styles.actionRow}>
              <Pressable style={[styles.secondary, styles.gitAction]} onPress={() => runWorkspaceGit('pull')}><Text style={styles.secondaryText}>↓ {t('Pull')}</Text></Pressable>
              <Pressable style={[styles.secondary, styles.gitAction]} onPress={() => runWorkspaceGit('push')}><Text style={styles.secondaryText}>↑ {t('Push')}</Text></Pressable>
              <Pressable style={[styles.secondary, styles.gitAction]} onPress={() => runWorkspaceGit('log')}><Text style={styles.secondaryText}>{t('History')}</Text></Pressable>
            </View>}
            <Text style={styles.label}>{t('Commit message')}</Text>
            <TextInput style={styles.input} value={commitMessage} onChangeText={setCommitMessage} placeholder={t('Describe your changes')} placeholderTextColor="#69758c" />
            <Pressable style={styles.primary} onPress={commitToGitHub}><Text style={styles.primaryText}>{t('Commit to GitHub')}</Text></Pressable>
            <Text style={styles.title}>{t('Branch operations')}</Text>
            <TextInput style={styles.input} value={newBranchName} onChangeText={setNewBranchName} placeholder={t('New branch name')} placeholderTextColor="#69758c" autoCapitalize="none" />
            <Pressable style={styles.secondary} onPress={createBranch}><Text style={styles.secondaryText}>{t('Create branch from current')}</Text></Pressable>
            <TextInput style={styles.input} value={mergeBranchName} onChangeText={setMergeBranchName} placeholder={t('Branch to merge into current')} placeholderTextColor="#69758c" autoCapitalize="none" />
            <Pressable style={styles.secondary} onPress={() => mergeBranch()}><Text style={styles.secondaryText}>{t('Merge branch')}</Text></Pressable>
            <Pressable style={styles.primary} onPress={loadGitLog}><Text style={styles.primaryText}>{t('Refresh commit history')}</Text></Pressable>
            {gitLog.map(commit => <View key={commit.sha} style={styles.row}><Text style={styles.rowText}>{commit.sha}  {commit.message}</Text><Text style={styles.muted}>{commit.author}</Text></View>)}
          </> : <View style={styles.answer}><Text style={styles.answerText}>{fileSource === 'local' ? t('This file is stored only on this device. Git is not included in the local Android shell yet.') : workspaceMode ? t('Open a workspace file from Explorer to enable source control.') : t('Open a repository file or clone a repository to enable Source Control.')}</Text></View>}
        </ScrollView>}
        {tab === 'terminal' && <View style={styles.terminalPage}>
          <View style={styles.terminalHeader}>
            <Text style={styles.terminalHeaderTitle}>{t('TERMINAL')}</Text>
            <Text numberOfLines={1} style={styles.terminalHeaderPath}>{terminalCwd ? `› ${terminalCwd}` : t('Starting on-device shell…')}</Text>
          </View>
          <ScrollView style={styles.terminalOutput}>
            {terminalHistory.map((line, index) => <Text key={`${index}-${line}`} style={[styles.terminalLine, line.startsWith('$') && styles.terminalCommand]}>{line}</Text>)}
          </ScrollView>
          <View style={styles.terminalInputRow}>
            <Text style={styles.promptSymbol}>$</Text>
            <TextInput style={styles.terminalInput} value={terminalInput} onChangeText={setTerminalInput} onSubmitEditing={runTerminalCommand} autoCapitalize="none" autoCorrect={false} placeholder={t('Run local Android shell command')} placeholderTextColor="#68758a" />
          </View>
        </View>}
        {tab === 'plugins' && <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
          <Text style={styles.title}>{t('Plugins')}</Text>
          {plugins.map(plugin => <View key={plugin.id} style={styles.pluginCard}>
            <Pressable onPress={() => togglePlugin(plugin.id)}><Text style={styles.cardTitle}>{plugin.enabled ? '●' : '○'}  {plugin.name}</Text></Pressable>
            <Text style={styles.muted}>{plugin.description}</Text><Pressable style={styles.secondary} onPress={() => runPlugin(plugin)}><Text style={styles.secondaryText}>{t('Run on editor')}</Text></Pressable>
          </View>)}
          {pluginOutput ? <View style={styles.answer}><Text style={styles.answerText}>{pluginOutput}</Text></View> : null}
          <Text style={styles.title}>{t('Create plugin')}</Text>
          <TextInput style={styles.input} value={newPluginName} onChangeText={setNewPluginName} placeholder={t('Plugin name')} placeholderTextColor="#69758c" />
          <TextInput style={[styles.input, styles.codeInput]} value={newPluginCode} onChangeText={setNewPluginCode} multiline autoCapitalize="none" />
          <Pressable style={styles.primary} onPress={addPlugin}><Text style={styles.primaryText}>{t('Create plugin')}</Text></Pressable>
          <Pressable style={styles.secondary} onPress={importPlugin}><Text style={styles.secondaryText}>{t('Import plugin JSON')}</Text></Pressable>
          <WebView ref={pluginWebView} source={{ html: '<html><body></body></html>' }} onMessage={onWebMessage} style={styles.hidden} />
        </ScrollView>}
        {tab === 'more' && <ScrollView style={styles.page} contentContainerStyle={styles.morePage}>
          <Text style={styles.title}>{t('Tools & settings')}</Text>
          <Text style={styles.muted}>{t('The editor, files, terminal, and Git are on the left activity bar.')}</Text>
          {([
            ['preview', '▶', t('Preview'), t('Run the current HTML page')],
            ['ai', '✦', t('AI assistant'), aiKey || backendToken ? t('Ask for help with your code') : t('Optional — configure when ready')],
            ['source', '⑂', t('Git'), t('Source Control')],
            ['plugins', '▧', t('Plugins'), t('Manage editor add-ons')],
            ['settings', '⚙', t('Account & settings'), githubUsername ? `${t('GitHub connected as @')}${githubUsername}` : t('Connect your GitHub account')],
          ] as const).map(([destination, icon, title, description]) => (
            <Pressable key={destination} style={styles.toolRow} onPress={() => setTab(destination)}>
              <Text style={styles.toolIcon}>{icon}</Text>
              <View style={styles.toolCopy}>
                <Text style={styles.toolTitle}>{title}</Text>
                <Text style={styles.toolDescription}>{description}</Text>
              </View>
              <Text style={styles.toolArrow}>›</Text>
            </Pressable>
          ))}
        </ScrollView>}
        {tab === 'settings' && <ScrollView style={styles.page} contentContainerStyle={styles.pageContent}>
          <Text style={styles.title}>{t('Account & settings')}</Text>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>GitHub</Text>
            {githubUsername ? <>
              <Text style={styles.muted}>{t('Connected as @')}{githubUsername}</Text>
              <Pressable style={styles.secondary} onPress={signOutFromGitHub}><Text style={styles.secondaryText}>{t('Sign out')}</Text></Pressable>
            </> : <>
              <Text style={styles.muted}>{t('Sign in once to browse repositories, including private ones. GitHub will show the requested access before you approve it; CodyX stores the session securely on this device.')}</Text>
              <Pressable style={styles.primary} onPress={signInWithGitHub} disabled={githubAuthLoading}>
                <Text style={styles.primaryText}>{githubAuthLoading ? t('Waiting for GitHub approval…') : t('Continue with GitHub')}</Text>
              </Pressable>
              {githubAuthLoading ? <Pressable style={styles.secondary} onPress={() => {
                githubAuthCancelled.current = true;
                setGithubAuthLoading(false);
                setGithubDeviceCode('');
              }}><Text style={styles.secondaryText}>{t('Cancel sign-in')}</Text></Pressable> : null}
              {githubDeviceCode ? <View style={styles.answer}>
                <Text style={styles.answerText}>{t('On GitHub, enter this one-time code:')}</Text>
                <Text selectable style={styles.deviceCode}>{githubDeviceCode}</Text>
              </View> : null}
              {!GITHUB_OAUTH_CLIENT_ID ? <Text style={styles.muted}>{t('One-time setup: create a GitHub OAuth App and share its public Client ID with me. Never share the Client Secret or an access token.')}</Text> : null}
            </>}
          </View>
          <Pressable style={styles.secondary} onPress={() => setShowManualGitHubToken(value => !value)}>
            <Text style={styles.secondaryText}>{showManualGitHubToken ? t('Hide') : t('Advanced')}{t(': use a GitHub token instead')}</Text>
          </Pressable>
          {showManualGitHubToken && <>
            <Text style={styles.label}>{t('Personal access token (optional)')}</Text>
            <TextInput style={styles.input} value={githubToken} onChangeText={setGithubToken} secureTextEntry placeholder={t('Only if you prefer manual setup')} placeholderTextColor="#69758c" autoCapitalize="none" />
          </>}
          <Pressable style={styles.secondary} onPress={() => setShowAiSettings(value => !value)}>
            <Text style={styles.secondaryText}>{showAiSettings ? t('Hide') : t('AI assistant')}{t(' (optional)')}</Text>
          </Pressable>
          {showAiSettings && <>
            <Text style={styles.muted}>{t('GitHub sign-in connects repositories. AI usage is separate and may require an account or API key from an AI provider.')}</Text>
            <Text style={styles.label}>{t('AI provider API key')}</Text><TextInput style={styles.input} value={aiKey} onChangeText={setAiKey} secureTextEntry placeholder={t('Optional')} placeholderTextColor="#69758c" />
            <Text style={styles.label}>{t('Provider API address')}</Text><TextInput style={styles.input} value={aiBase} onChangeText={setAiBase} autoCapitalize="none" />
            <Text style={styles.label}>{t('Model')}</Text><TextInput style={styles.input} value={aiModel} onChangeText={setAiModel} autoCapitalize="none" />
          </>}
          <Pressable style={styles.secondary} onPress={() => setShowAdvancedServer(value => !value)}><Text style={styles.secondaryText}>{showAdvancedServer ? t('Hide') : t('Advanced')}{t(' remote server settings (optional)')}</Text></Pressable>
          {showAdvancedServer && <>
            <Text style={styles.label}>{t('Backend address')}</Text><TextInput style={styles.input} value={backendUrl} onChangeText={setBackendUrl} autoCapitalize="none" autoCorrect={false} placeholder="http://192.168.1.20:8787" placeholderTextColor="#69758c" />
            <Text style={styles.label}>{t('Backend password')}</Text><TextInput style={styles.input} value={backendToken} onChangeText={setBackendToken} secureTextEntry autoCapitalize="none" placeholder={t('Optional')} placeholderTextColor="#69758c" />
            <Text style={styles.label}>{t('Collaboration room')}</Text><TextInput style={styles.input} value={collaborationRoom} onChangeText={setCollaborationRoom} autoCapitalize="none" autoCorrect={false} />
          </>}
          <Pressable style={styles.primary} onPress={saveSecrets}><Text style={styles.primaryText}>{t('Save preferences')}</Text></Pressable>
          <View style={styles.actionRow}><Pressable style={styles.secondary} onPress={importFile}><Text style={styles.secondaryText}>{t('Import file')}</Text></Pressable><Pressable style={styles.secondary} onPress={saveFile}><Text style={styles.secondaryText}>{t('Export file')}</Text></Pressable></View>
        </ScrollView>}
        </View>
      </View>
      {tab === 'editor' ? <View style={styles.statusBar}>
          <Pressable style={styles.statusItem} accessibilityRole="button" accessibilityLabel="Ветка Git" onPress={() => setTab('source')}><Text style={styles.statusText}>⑂ {selectedBranch || 'main'}</Text></Pressable>
          <Text style={styles.statusText}>● 0</Text>
          <View style={styles.statusSpacer} />
          <Text style={styles.statusText}>Стр. {code.split('\n').length}, Стлб. 1</Text>
          <Text style={styles.statusText}>{selectedFile?.name.split('.').pop()?.toUpperCase() ?? 'HTML'}</Text>
          <Text style={styles.statusText}>UTF-8</Text>
        </View> : null}
      <View style={styles.activityRail}>
        <ActivityButton id="files" label={t('Files')} />
        <ActivityButton id="ai" label={t('AI')} />
        <ActivityButton id="editor" label={t('Code')} />
        <ActivityButton id="terminal" label={t('Terminal')} />
        <ActivityButton id="more" label={t('More')} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#212121' },
  header: { height: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, backgroundColor: '#212121', borderBottomWidth: 1, borderBottomColor: '#343434' },
  headerMenu: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  headerMenuText: { color: '#cccccc', fontSize: 20 },
  headerTitle: { flex: 1, paddingLeft: 4 },
  logo: { color: '#f0f0f0', fontSize: 14, fontWeight: '700', letterSpacing: 0.2 },
  logoAccent: { color: '#b7a5ff' },
  workspaceName: { color: '#a0a0a0', fontSize: 12, marginTop: 1 },
  headerAction: { width: 44, height: 48, alignItems: 'center', justifyContent: 'center' },
  headerActionText: { color: '#cccccc', fontSize: 18 },
  workbench: { flex: 1, backgroundColor: '#212121' },
  activityRail: { height: 64, flexDirection: 'row', alignItems: 'stretch', paddingHorizontal: 3, backgroundColor: '#212121', borderTopWidth: 1, borderTopColor: '#383838' },
  activityButton: { flex: 1, minWidth: 48, height: 62, alignItems: 'center', justifyContent: 'center', borderTopWidth: 2, borderTopColor: 'transparent' },
  activityButtonActive: { borderTopColor: '#d0bcff', backgroundColor: '#2b2b2b' },
  activityIcon: { color: '#a0a0a0', fontSize: 19, fontWeight: '500' },
  activityLabel: { color: '#a0a0a0', fontSize: 10, marginTop: 3 },
  activityIconActive: { color: '#ffffff' },
  workbenchMain: { flex: 1, minWidth: 0 },
  fill: { flex: 1, backgroundColor: '#212121' },
  hidden: { height: 1, width: 1, opacity: 0 },
  page: { flex: 1, backgroundColor: '#212121' },
  pageContent: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24 },
  morePage: { padding: 16, paddingBottom: 24 },
  chatScreen: { flex: 1, backgroundColor: '#212121' },
  chatHistory: { flex: 1 },
  chatHistoryContent: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 24 },
  newChatButton: { minHeight: 50, justifyContent: 'center', paddingHorizontal: 16, backgroundColor: '#303030', borderWidth: 1, borderColor: '#414141', borderRadius: 16 },
  newChatButtonText: { color: '#eeeeee', fontSize: 15, fontWeight: '600' },
  historySectionTitle: { color: '#a0a0a0', fontSize: 12, fontWeight: '600', marginTop: 24, marginBottom: 8, paddingHorizontal: 4 },
  historyRow: { minHeight: 66, justifyContent: 'center', paddingHorizontal: 14, marginBottom: 4, borderRadius: 14 },
  historyRowActive: { backgroundColor: '#303030' },
  historyTitle: { color: '#e8e8e8', fontSize: 14, fontWeight: '600' },
  historyPreview: { color: '#a0a0a0', fontSize: 12, marginTop: 4 },
  chatMessagesScroll: { flex: 1 },
  chatMessages: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 20, paddingBottom: 12 },
  chatWelcome: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 8, paddingBottom: 28 },
  chatWelcomeTitle: { color: '#f0f0f0', fontSize: 28, fontWeight: '600', letterSpacing: -0.5 },
  chatWelcomeSubtitle: { color: '#a0a0a0', fontSize: 14, lineHeight: 21, marginTop: 10, maxWidth: 320 },
  suggestionList: { marginTop: 22, gap: 8 },
  suggestionChip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, backgroundColor: '#292929', borderWidth: 1, borderColor: '#3a3a3a', borderRadius: 14 },
  suggestionText: { color: '#d8d8d8', fontSize: 13 },
  messageRow: { width: '100%', marginBottom: 14 },
  userMessageRow: { alignItems: 'flex-end' },
  assistantMessageRow: { alignItems: 'flex-start' },
  messageBubble: { maxWidth: '94%', paddingHorizontal: 15, paddingVertical: 12, borderRadius: 18 },
  userMessageBubble: { backgroundColor: '#343434', borderBottomRightRadius: 6 },
  assistantMessageBubble: { backgroundColor: '#292929', borderBottomLeftRadius: 6 },
  messageText: { color: '#ededed', fontSize: 15, lineHeight: 23 },
  applyCodeButton: { minHeight: 42, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 14, marginTop: 12, backgroundColor: '#ececec', borderRadius: 21 },
  applyCodeButtonText: { color: '#202020', fontSize: 13, fontWeight: '700' },
  chatMuted: { color: '#a0a0a0', fontSize: 13, lineHeight: 19 },
  chatComposerArea: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10 },
  aiSetupNotice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, marginBottom: 10, backgroundColor: '#302d38', borderWidth: 1, borderColor: '#484051', borderRadius: 14 },
  aiSetupNoticeText: { flex: 1, color: '#e6def5', fontSize: 12, lineHeight: 17 },
  aiSetupArrow: { color: '#d0bcff', fontSize: 22, marginLeft: 8 },
  contextRow: { minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  contextChip: { minHeight: 34, justifyContent: 'center', paddingHorizontal: 12, backgroundColor: '#2b2b2b', borderWidth: 1, borderColor: '#3d3d3d', borderRadius: 17 },
  contextChipText: { color: '#d5d5d5', fontSize: 12 },
  agentModeChip: { minHeight: 34, justifyContent: 'center', paddingHorizontal: 12, backgroundColor: '#2b2b2b', borderWidth: 1, borderColor: '#3d3d3d', borderRadius: 17 },
  agentModeChipActive: { backgroundColor: '#3a3347', borderColor: '#8f79c4' },
  agentModeChipText: { color: '#b8b8b8', fontSize: 12 },
  agentModeChipTextActive: { color: '#e5dcff' },
  contextRepo: { flex: 1, color: '#a0a0a0', fontSize: 12 },
  chatComposer: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 8, backgroundColor: '#2a2a2a', borderWidth: 1, borderColor: '#414141', borderRadius: 22 },
  chatInput: { minHeight: 44, maxHeight: 128, paddingTop: 8, paddingBottom: 8, color: '#eeeeee', fontSize: 15, lineHeight: 21, textAlignVertical: 'top' },
  composerActions: { minHeight: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  composerHint: { flex: 1, color: '#939393', fontSize: 10, marginRight: 8 },
  sendButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', backgroundColor: '#eeeeee', borderRadius: 20 },
  sendButtonDisabled: { backgroundColor: '#555555' },
  sendButtonText: { color: '#202020', fontSize: 24, lineHeight: 28, fontWeight: '700', marginTop: -3 },
  title: { color: '#eeeeee', fontSize: 19, fontWeight: '600', marginBottom: 14, marginTop: 8 },
  card: { padding: 16, backgroundColor: '#2a2a2a', borderWidth: 1, borderColor: '#393939', borderRadius: 16, marginBottom: 12 },
  cardTitle: { color: '#eeeeee', fontSize: 15, fontWeight: '600' },
  deviceCode: { color: '#ffffff', fontSize: 28, fontWeight: '800', letterSpacing: 4, textAlign: 'center', marginTop: 12 },
  muted: { color: '#a0a0a0', marginTop: 6, fontSize: 13, lineHeight: 19 },
  row: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#333333' },
  rowText: { color: '#cccccc', fontSize: 13 },
  answer: { marginTop: 12, backgroundColor: '#2a2a2a', padding: 16, borderWidth: 1, borderColor: '#393939', borderRadius: 16 },
  answerText: { color: '#e2e2e2', lineHeight: 22, fontSize: 14 },
  pluginCard: { backgroundColor: '#2a2a2a', borderWidth: 1, borderColor: '#393939', borderRadius: 16, padding: 16, marginBottom: 10 },
  input: { minHeight: 48, color: '#eeeeee', backgroundColor: '#2a2a2a', borderWidth: 1, borderColor: '#414141', borderRadius: 12, paddingHorizontal: 14, marginBottom: 12, fontSize: 15 },
  codeInput: { height: 100, textAlignVertical: 'top', paddingTop: 10, fontFamily: 'monospace' },
  label: { color: '#cccccc', fontSize: 12, marginBottom: 6 },
  primary: { minHeight: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ececec', borderRadius: 24, marginTop: 10, paddingHorizontal: 18 },
  primaryText: { color: '#202020', fontWeight: '700', fontSize: 14 },
  secondary: { minHeight: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: '#303030', borderWidth: 1, borderColor: '#414141', borderRadius: 24, marginTop: 10, paddingHorizontal: 16 },
  secondaryText: { color: '#e2e2e2', fontWeight: '600', fontSize: 14 },
  actionRow: { flexDirection: 'row', gap: 10 },
  branchStrip: { flexGrow: 0, paddingVertical: 8, backgroundColor: '#212121' },
  branchChip: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 14, backgroundColor: '#2a2a2a', borderWidth: 1, borderColor: '#414141', borderRadius: 20, marginRight: 8 },
  activeBranchChip: { backgroundColor: '#393344', borderColor: '#a98bfa' },
  branchText: { color: '#dedede', fontSize: 12 },
  activeBranchText: { color: '#ffffff', fontWeight: '800' },
  terminalPage: { flex: 1, backgroundColor: '#212121', padding: 16 },
  terminalHeader: { minHeight: 44, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: '#383838', marginBottom: 10 },
  terminalHeaderTitle: { color: '#eeeeee', fontSize: 12, fontWeight: '700', letterSpacing: 0.5 },
  terminalHeaderPath: { color: '#a0a0a0', fontSize: 11, marginTop: 3 },
  terminalOutput: { flex: 1 },
  terminalLine: { color: '#e0e0e0', fontFamily: 'monospace', fontSize: 14, lineHeight: 23 },
  terminalCommand: { color: '#c4b5fd', marginTop: 6 },
  terminalInputRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#383838' },
  promptSymbol: { width: 24, color: '#c4b5fd', fontFamily: 'monospace', fontSize: 17, fontWeight: '800' },
  terminalInput: { flex: 1, minHeight: 48, color: '#eeeeee', fontFamily: 'monospace', fontSize: 14 },
  toolRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, marginTop: 10, backgroundColor: '#2a2a2a', borderWidth: 1, borderColor: '#393939', borderRadius: 16 },
  toolIcon: { width: 42, color: '#c4b5fd', fontSize: 21, textAlign: 'center' },
  toolCopy: { flex: 1, paddingVertical: 10, paddingHorizontal: 8 },
  toolTitle: { color: '#eeeeee', fontSize: 15, fontWeight: '600' },
  toolDescription: { color: '#a0a0a0', fontSize: 12, marginTop: 4 },
  toolArrow: { color: '#a0a0a0', fontSize: 23, paddingHorizontal: 8 },
  editorTabs: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#252525', borderBottomWidth: 1, borderBottomColor: '#383838' },
  editorFileTab: { height: 46, minWidth: 140, maxWidth: '80%', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, backgroundColor: '#212121', borderTopWidth: 2, borderTopColor: '#b7a5ff' },
  fileTypeIcon: { color: '#e5c07b', fontSize: 13, marginRight: 8 },
  editorFileName: { color: '#eeeeee', fontSize: 13, flexShrink: 1 },
  editorDirty: { color: '#cccccc', fontSize: 8, marginLeft: 10 },
  editorTabAction: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  editorTabActionText: { color: '#d4d4d4', fontSize: 20 },
  breadcrumb: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 14, backgroundColor: '#212121' },
  breadcrumbText: { color: '#a0a0a0', fontSize: 12 },
  explorerHeading: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14 },
  explorerTitle: { color: '#eeeeee', fontSize: 14, letterSpacing: 0.2, fontWeight: '600' },
  explorerActions: { color: '#cccccc', fontSize: 18, paddingHorizontal: 8 },
  sectionHeading: { minHeight: 42, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, backgroundColor: '#2a2a2a', borderRadius: 10, marginVertical: 4 },
  sectionChevron: { width: 22, color: '#bcbcbc', fontSize: 15 },
  sectionHeadingText: { flex: 1, color: '#dedede', fontSize: 12, fontWeight: '600', letterSpacing: 0.2 },
  openEditorRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', paddingLeft: 14 },
  repoRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14 },
  repoIcon: { color: '#b7a5ff', marginRight: 9 },
  fileSearch: { minHeight: 46, marginHorizontal: 0, marginVertical: 8, paddingHorizontal: 14, color: '#eeeeee', fontSize: 14, backgroundColor: '#2a2a2a', borderWidth: 1, borderColor: '#414141', borderRadius: 12 },
  cloneButton: { minHeight: 38, justifyContent: 'center', paddingHorizontal: 12, backgroundColor: '#0e639c', marginHorizontal: 10, marginVertical: 7 },
  cloneButtonText: { color: '#ffffff', fontSize: 12, fontWeight: '600' },
  gitAction: { flex: 1, paddingHorizontal: 4 },
  emptyExplorer: { color: '#a0a0a0', paddingHorizontal: 4, paddingVertical: 16, fontSize: 14, lineHeight: 20 },
  fileRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center' },
  fileName: { color: '#e0e0e0', fontSize: 14, flexShrink: 1 },
  statusBar: { height: 26, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, backgroundColor: '#303030', borderTopWidth: 1, borderTopColor: '#383838' },
  statusItem: { minHeight: 26, justifyContent: 'center', marginRight: 10 },
  statusText: { color: '#d2d2d2', fontSize: 10, marginLeft: 6 },
  statusSpacer: { flex: 1 },
});
