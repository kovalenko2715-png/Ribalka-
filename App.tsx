import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as SecureStore from 'expo-secure-store';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';

type Tab = 'files' | 'editor' | 'preview' | 'ai' | 'source' | 'terminal' | 'plugins' | 'settings';
type Repo = { id: number; name: string; full_name: string; private: boolean; default_branch: string };
type Plugin = { id: string; name: string; description: string; code: string; enabled: boolean };
type GitFile = { name: string; path: string; type: string; sha: string };

const SAMPLE_HTML = `<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui;background:#09111f;color:#dfe9ff;padding:24px}
.card{max-width:680px;margin:auto;padding:24px;border:1px solid #263858;border-radius:16px;background:#111c2e}
button{background:#7c5cff;color:white;border:0;border-radius:10px;padding:12px 16px}</style></head>
<body><div class="card"><h1>Mobile IDE</h1><p>HTML preview is working.</p>
<button onclick="document.querySelector('p').textContent='Hello from preview!'">Run</button></div></body></html>`;

const DEFAULT_PLUGINS: Plugin[] = [
  { id: 'wrap-bold', name: 'Wrap in <strong>', description: 'Wrap selected text in strong tags', enabled: true, code: `return '<strong>' + input + '</strong>';` },
  { id: 'to-upper', name: 'Uppercase', description: 'Convert text to uppercase', enabled: true, code: `return input.toUpperCase();` },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('editor');
  const [code, setCode] = useState(SAMPLE_HTML);
  const [repos, setRepos] = useState<Repo[]>([]);
  const [selectedRepo, setSelectedRepo] = useState<Repo | null>(null);
  const [files, setFiles] = useState<GitFile[]>([]);
  const [branches, setBranches] = useState<{ name: string }[]>([]);
  const [selectedBranch, setSelectedBranch] = useState('');
  const [selectedFile, setSelectedFile] = useState<GitFile | null>(null);
  const [commitMessage, setCommitMessage] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [mergeBranchName, setMergeBranchName] = useState('');
  const [gitLog, setGitLog] = useState<{ sha: string; message: string; author: string }[]>([]);
  const [terminalHistory, setTerminalHistory] = useState<string[]>(['CodyX shell ready', 'Try: help']);
  const [terminalInput, setTerminalInput] = useState('');
  const [githubToken, setGithubToken] = useState('');
  const [aiKey, setAiKey] = useState('');
  const [aiBase, setAiBase] = useState('https://api.openai.com/v1');
  const [aiModel, setAiModel] = useState('gpt-4o-mini');
  const [backendUrl, setBackendUrl] = useState('http://localhost:8787');
  const [collaborationRoom, setCollaborationRoom] = useState('codyx-room');
  const [prompt, setPrompt] = useState('');
  const [aiAnswer, setAiAnswer] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [plugins, setPlugins] = useState<Plugin[]>(DEFAULT_PLUGINS);
  const [newPluginName, setNewPluginName] = useState('');
  const [newPluginCode, setNewPluginCode] = useState(`return input.replace(/TODO/g, 'DONE');`);
  const [pluginOutput, setPluginOutput] = useState('');
  const pluginWebView = useRef<any>(null);
  const editorWebView = useRef<any>(null);
  const collaborationSocket = useRef<WebSocket | null>(null);
  const suppressCodeBroadcast = useRef(false);

  useEffect(() => {
    (async () => {
      setGithubToken((await SecureStore.getItemAsync('githubToken')) ?? '');
      setAiKey((await SecureStore.getItemAsync('aiKey')) ?? '');
      setAiBase((await AsyncStorage.getItem('aiBase')) ?? 'https://api.openai.com/v1');
      setAiModel((await AsyncStorage.getItem('aiModel')) ?? 'gpt-4o-mini');
      setBackendUrl((await AsyncStorage.getItem('backendUrl')) ?? 'http://localhost:8787');
      setCollaborationRoom((await AsyncStorage.getItem('collaborationRoom')) ?? 'codyx-room');
      setCode((await AsyncStorage.getItem('lastCode')) ?? SAMPLE_HTML);
      const storedPlugins = await AsyncStorage.getItem('plugins');
      if (storedPlugins) setPlugins(JSON.parse(storedPlugins));
    })();
  }, []);

  useEffect(() => {
    AsyncStorage.setItem('lastCode', code);
    if (suppressCodeBroadcast.current) {
      suppressCodeBroadcast.current = false;
    } else if (collaborationSocket.current?.readyState === WebSocket.OPEN) {
      collaborationSocket.current.send(JSON.stringify({ type: 'code', value: code }));
    }
  }, [code]);

  useEffect(() => {
    const wsUrl = backendUrl.replace(/^http/, 'ws').replace(/\/$/, '') + `/collaboration?room=${encodeURIComponent(collaborationRoom)}`;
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
  }, [backendUrl, collaborationRoom]);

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
    if (aiKey) await SecureStore.setItemAsync('aiKey', aiKey);
    await AsyncStorage.multiSet([['aiBase', aiBase], ['aiModel', aiModel]]);
    await AsyncStorage.multiSet([['backendUrl', backendUrl], ['collaborationRoom', collaborationRoom]]);
    Alert.alert('Saved', 'Credentials are stored only on this device.');
  }

  async function loadRepos() {
    if (!githubToken) {
      Alert.alert('GitHub token required', 'Create a fine-grained token in Settings.');
      setTab('settings');
      return;
    }
    try {
      const response = await fetch('https://api.github.com/user/repos?per_page=100&sort=updated', {
        headers: { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) throw new Error(`GitHub error ${response.status}`);
      setRepos(await response.json());
    } catch (error: any) {
      Alert.alert('GitHub', error.message);
    }
  }

  async function loadRepo(repo: Repo) {
    setSelectedRepo(repo);
    setSelectedBranch(repo.default_branch);
    try {
      const headers = { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json' };
      const [contentsResponse, branchesResponse] = await Promise.all([
        fetch(`https://api.github.com/repos/${repo.full_name}/git/trees/${repo.default_branch}?recursive=1`, { headers }),
        fetch(`https://api.github.com/repos/${repo.full_name}/branches?per_page=100`, { headers }),
      ]);
      if (!contentsResponse.ok) throw new Error(`GitHub error ${contentsResponse.status}`);
      if (!branchesResponse.ok) throw new Error(`GitHub error ${branchesResponse.status}`);
      const tree = await contentsResponse.json();
      setFiles(tree.tree?.filter((item: any) => item.type === 'blob').map((item: any) => ({
        name: item.path.split('/').pop(),
        path: item.path,
        type: 'file',
        sha: item.sha,
      })) ?? []);
      setBranches(await branchesResponse.json());
    } catch (error: any) {
      Alert.alert('Repository', error.message);
    }
  }

  async function switchBranch(branch: string) {
    if (!selectedRepo) return;
    setSelectedBranch(branch);
    try {
      const response = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/git/trees/${branch}?recursive=1`, {
        headers: { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) throw new Error(`GitHub error ${response.status}`);
      const tree = await response.json();
      setFiles(tree.tree?.filter((item: any) => item.type === 'blob').map((item: any) => ({
        name: item.path.split('/').pop(),
        path: item.path,
        type: 'file',
        sha: item.sha,
      })) ?? []);
    } catch (error: any) {
      Alert.alert('Branch', error.message);
    }
  }

  async function openGitHubFile(file: GitFile) {
    if (!selectedRepo) return;
    const response = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/contents/${encodeURIComponent(file.path)}?ref=${encodeURIComponent(selectedBranch)}`, {
      headers: { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github.raw+json' },
    });
    if (!response.ok) return Alert.alert('Cannot open file', `GitHub error ${response.status}`);
    setSelectedFile(file);
    setCode(await response.text());
    setTab('editor');
  }

  async function commitToGitHub() {
    if (!selectedRepo || !selectedFile) return Alert.alert('Source Control', 'Open a GitHub file first.');
    if (!commitMessage.trim()) return Alert.alert('Source Control', 'Enter a commit message.');
    try {
      const headers = { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' };
      const fileResponse = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/contents/${encodeURIComponent(selectedFile.path)}?ref=${encodeURIComponent(selectedBranch)}`, { headers });
      if (!fileResponse.ok) throw new Error(`Cannot read file SHA: ${fileResponse.status}`);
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
      if (!response.ok) throw new Error(data.message ?? `GitHub error ${response.status}`);
      setSelectedFile({ ...selectedFile, sha: data.content.sha });
      setCommitMessage('');
      Alert.alert('Committed', `Updated ${selectedFile.path}`);
    } catch (error: any) {
      Alert.alert('Commit failed', error.message);
    }
  }

  async function loadGitLog() {
    if (!selectedRepo) return;
    try {
      const response = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/commits?sha=${encodeURIComponent(selectedBranch)}&per_page=30`, {
        headers: { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) throw new Error(`GitHub error ${response.status}`);
      const data = await response.json();
      setGitLog(data.map((commit: any) => ({
        sha: commit.sha.slice(0, 7),
        message: commit.commit.message,
        author: commit.commit.author?.name ?? 'Unknown',
      })));
    } catch (error: any) {
      Alert.alert('Git log', error.message);
    }
  }

  async function createBranch() {
    if (!selectedRepo || !newBranchName.trim()) return;
    try {
      const headers = { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' };
      const branchResponse = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/git/ref/heads/${encodeURIComponent(selectedBranch)}`, { headers });
      if (!branchResponse.ok) throw new Error(`Cannot resolve branch: ${branchResponse.status}`);
      const branch = await branchResponse.json();
      const response = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/git/refs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ref: `refs/heads/${newBranchName.trim()}`, sha: branch.object.sha }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? `GitHub error ${response.status}`);
      setBranches(current => [...current, { name: newBranchName.trim() }]);
      setSelectedBranch(newBranchName.trim());
      setNewBranchName('');
      Alert.alert('Branch created', data.ref);
    } catch (error: any) {
      Alert.alert('Create branch', error.message);
    }
  }

  async function mergeBranch(headOverride?: string) {
    const head = (headOverride ?? mergeBranchName).trim();
    if (!selectedRepo || !head) return;
    try {
      const response = await fetch(`https://api.github.com/repos/${selectedRepo.full_name}/merges`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${githubToken}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ base: selectedBranch, head }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? `Merge error ${response.status}`);
      setMergeBranchName('');
      await loadGitLog();
      Alert.alert('Merged', data.sha ? `Merge commit ${data.sha.slice(0, 7)} created` : 'Merge completed');
    } catch (error: any) {
      Alert.alert('Merge', error.message);
    }
  }

  async function askAI() {
    if (!prompt.trim()) return Alert.alert('AI', 'Enter a prompt.');
    setAiLoading(true);
    try {
      const messages = [
        { role: 'system', content: 'You are a mobile coding assistant. Improve the supplied code and explain the changes briefly.' },
        { role: 'user', content: `${prompt}\n\nCurrent code:\n\`\`\`\n${code}\n\`\`\`` },
      ];
      let response = await fetch(`${backendUrl.replace(/\/$/, '')}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: aiModel, messages }),
      }).catch(() => null);

      if (!response) {
        if (!aiKey) throw new Error('Configure the server or enter an API key.');
        response = await fetch(`${aiBase.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${aiKey}` },
        body: JSON.stringify({
          model: aiModel,
          messages,
        }),
      });
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message ?? `AI error ${response.status}`);
      setAiAnswer(data.choices?.[0]?.message?.content ?? 'No answer');
    } catch (error: any) {
      Alert.alert('AI', error.message);
    } finally {
      setAiLoading(false);
    }
  }

  function applyAIAnswer() {
    const match = aiAnswer.match(/```(?:[\w+-]*)?\n([\s\S]*?)\n```/);
    if (!match) return Alert.alert('AI', 'No code block found in the answer.');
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
    if (!plugin.enabled) return Alert.alert('Plugin', 'Enable this plugin first.');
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
      if (typeof parsed.code !== 'string' || typeof parsed.name !== 'string') throw new Error('Plugin JSON needs name and code fields.');
      const next = [...plugins, { id: parsed.id || `plugin-${Date.now()}`, name: parsed.name, description: parsed.description || 'Imported plugin', code: parsed.code, enabled: true }];
      setPlugins(next);
      await AsyncStorage.setItem('plugins', JSON.stringify(next));
      Alert.alert('Plugin imported', parsed.name);
    } catch (error: any) {
      Alert.alert('Plugin import', error.message);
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
    if (!['clear', 'help'].includes(command.split(/\s+/)[0])) {
      try {
        const response = await fetch(`${backendUrl.replace(/\/$/, '')}/api/terminal`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command, repo: selectedRepo?.name }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `Terminal error ${response.status}`);
        setTerminalHistory(history => [...history, `$ ${command}`, (data.stdout || data.stderr || '').trim() || `(exit ${data.code})`]);
        setTerminalInput('');
        return;
      } catch (error: any) {
        setTerminalHistory(history => [...history, `$ ${command}`, `Backend unavailable: ${error.message}`]);
        setTerminalInput('');
        return;
      }
    }
    const [name, ...args] = command.split(/\s+/);
    let output: string;
    switch (name) {
      case 'help':
        output = 'Commands: help, clear, pwd, ls, cat <file>, echo <text>, git status, git branch, git log, git pull, git merge <branch>';
        break;
      case 'clear':
        setTerminalHistory([]);
        setTerminalInput('');
        return;
      case 'pwd':
        output = selectedRepo ? `/workspace/${selectedRepo.name}` : '/workspace';
        break;
      case 'ls':
        output = files.length ? files.map(file => file.path).join('\n') : 'No repository loaded';
        break;
      case 'cat':
        output = args[0] ? (selectedFile?.path === args.join(' ') ? code : `Open ${args.join(' ')} from Files`) : 'Usage: cat <file>';
        break;
      case 'echo':
        output = args.join(' ');
        break;
      case 'git':
        if (args[0] === 'status') output = selectedFile ? `On branch ${selectedBranch}\nModified: ${selectedFile.path}` : `On branch ${selectedBranch || 'unknown'}`;
        else if (args[0] === 'branch') output = branches.map(branch => `${branch.name === selectedBranch ? '*' : ' '} ${branch.name}`).join('\n') || selectedBranch;
        else if (args[0] === 'log') output = gitLog.length ? gitLog.map(commit => `${commit.sha} ${commit.message}`).join('\n') : 'Use Git history refresh in Source Control.';
        else if (args[0] === 'pull') {
          if (!selectedRepo) output = 'No repository selected';
          else {
            switchBranch(selectedBranch);
            output = `Pulled latest file tree for ${selectedRepo.full_name}:${selectedBranch}`;
          }
        } else if (args[0] === 'merge') {
          if (!selectedRepo || !args[1]) output = 'Usage: git merge <branch>';
          else {
            const branchName = args.slice(1).join(' ').trim();
            setMergeBranchName(branchName);
            mergeBranch(branchName);
            output = `Started merge of ${branchName}`;
          }
        }
        else output = 'Usage: git status | git branch | git log';
        break;
      default:
        output = `${name}: command not found. Native process execution requires a workspace service.`;
    }
    setTerminalHistory(history => [...history, `$ ${command}`, output]);
    setTerminalInput('');
  }

  function onWebMessage(event: any) {
    try {
      const message = JSON.parse(event.nativeEvent.data);
      if (message.type === 'code') setCode(message.value);
      if (message.type === 'plugin') setPluginOutput(String(message.value));
      if (message.type === 'pluginError') Alert.alert('Plugin error', message.value);
    } catch {}
  }

  function TabButton({ id, label }: { id: Tab; label: string }) {
    return <Pressable onPress={() => { if (id === 'files') loadRepos(); setTab(id); }} style={[styles.tab, tab === id && styles.activeTab]}><Text style={[styles.tabText, tab === id && styles.activeTabText]}>{label}</Text></Pressable>;
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar style="light" />
      <View style={styles.header}><Text style={styles.logo}>CODY<Text style={styles.logoAccent}>X</Text></Text><Text style={styles.status}>ANDROID WORKSPACE</Text></View>
      <View style={styles.body}>
        {tab === 'editor' && <WebView ref={editorWebView} source={{ html: editorHtml }} onMessage={onWebMessage} style={styles.fill} originWhitelist={['*']} />}
        {tab === 'preview' && <WebView source={{ html: code }} style={styles.fill} originWhitelist={['*']} />}
        {tab === 'files' && <ScrollView style={styles.page}>
          <Text style={styles.title}>GitHub repositories</Text>
          {repos.map(repo => <Pressable key={repo.id} style={styles.card} onPress={() => loadRepo(repo)}>
            <Text style={styles.cardTitle}>{repo.full_name}</Text><Text style={styles.muted}>{repo.private ? 'Private' : 'Public'} · {repo.default_branch}</Text>
          </Pressable>)}
          {selectedRepo && <>
            <Text style={styles.title}>{selectedRepo.full_name}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.branchStrip}>
              {branches.map(branch => <Pressable key={branch.name} onPress={() => switchBranch(branch.name)} style={[styles.branchChip, selectedBranch === branch.name && styles.activeBranchChip]}>
                <Text style={[styles.branchText, selectedBranch === branch.name && styles.activeBranchText]}>{branch.name}</Text>
              </Pressable>)}
            </ScrollView>
            {files.map(file => <Pressable key={file.sha || file.path} style={styles.row} onPress={() => openGitHubFile(file)}>
            <Text style={styles.rowText}>{file.type === 'dir' ? '▣' : '◇'}  {file.name}</Text>
          </Pressable>)}
          </>}
        </ScrollView>}
        {tab === 'ai' && <ScrollView style={styles.page} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>AI assistant</Text>
          <TextInput style={styles.prompt} value={prompt} onChangeText={setPrompt} multiline placeholder="Ask to refactor or explain the code..." placeholderTextColor="#69758c" />
          <Pressable style={styles.primary} onPress={askAI}><Text style={styles.primaryText}>{aiLoading ? 'Thinking...' : 'Send to AI'}</Text></Pressable>
          {aiAnswer ? <><View style={styles.answer}><Text style={styles.answerText}>{aiAnswer}</Text></View><Pressable style={styles.primary} onPress={applyAIAnswer}><Text style={styles.primaryText}>Apply first code block</Text></Pressable></> : null}
        </ScrollView>}
        {tab === 'source' && <ScrollView style={styles.page}>
          <Text style={styles.title}>Source Control</Text>
          {selectedRepo && selectedFile ? <>
            <View style={styles.card}><Text style={styles.cardTitle}>{selectedFile.path}</Text><Text style={styles.muted}>{selectedRepo.full_name} · {selectedBranch}</Text></View>
            <Text style={styles.label}>Commit message</Text>
            <TextInput style={styles.input} value={commitMessage} onChangeText={setCommitMessage} placeholder="Describe your changes" placeholderTextColor="#69758c" />
            <Pressable style={styles.primary} onPress={commitToGitHub}><Text style={styles.primaryText}>Commit to GitHub</Text></Pressable>
            <Text style={styles.title}>Branch operations</Text>
            <TextInput style={styles.input} value={newBranchName} onChangeText={setNewBranchName} placeholder="New branch name" placeholderTextColor="#69758c" autoCapitalize="none" />
            <Pressable style={styles.secondary} onPress={createBranch}><Text style={styles.secondaryText}>Create branch from current</Text></Pressable>
            <TextInput style={styles.input} value={mergeBranchName} onChangeText={setMergeBranchName} placeholder="Branch to merge into current" placeholderTextColor="#69758c" autoCapitalize="none" />
            <Pressable style={styles.secondary} onPress={() => mergeBranch()}><Text style={styles.secondaryText}>Merge branch</Text></Pressable>
            <Pressable style={styles.primary} onPress={loadGitLog}><Text style={styles.primaryText}>Refresh commit history</Text></Pressable>
            {gitLog.map(commit => <View key={commit.sha} style={styles.row}><Text style={styles.rowText}>{commit.sha}  {commit.message}</Text><Text style={styles.muted}>{commit.author}</Text></View>)}
          </> : <View style={styles.answer}><Text style={styles.answerText}>Open a repository file from Files to enable source control.</Text></View>}
        </ScrollView>}
        {tab === 'terminal' && <View style={styles.terminalPage}>
          <ScrollView style={styles.terminalOutput}>
            {terminalHistory.map((line, index) => <Text key={`${index}-${line}`} style={[styles.terminalLine, line.startsWith('$') && styles.terminalCommand]}>{line}</Text>)}
          </ScrollView>
          <View style={styles.terminalInputRow}>
            <Text style={styles.promptSymbol}>$</Text>
            <TextInput style={styles.terminalInput} value={terminalInput} onChangeText={setTerminalInput} onSubmitEditing={runTerminalCommand} autoCapitalize="none" autoCorrect={false} placeholder="Enter command" placeholderTextColor="#68758a" />
          </View>
        </View>}
        {tab === 'plugins' && <ScrollView style={styles.page}>
          <Text style={styles.title}>Plugins</Text>
          {plugins.map(plugin => <View key={plugin.id} style={styles.pluginCard}>
            <Pressable onPress={() => togglePlugin(plugin.id)}><Text style={styles.cardTitle}>{plugin.enabled ? '●' : '○'}  {plugin.name}</Text></Pressable>
            <Text style={styles.muted}>{plugin.description}</Text><Pressable style={styles.secondary} onPress={() => runPlugin(plugin)}><Text style={styles.secondaryText}>Run on editor</Text></Pressable>
          </View>)}
          {pluginOutput ? <View style={styles.answer}><Text style={styles.answerText}>{pluginOutput}</Text></View> : null}
          <Text style={styles.title}>Create plugin</Text>
          <TextInput style={styles.input} value={newPluginName} onChangeText={setNewPluginName} placeholder="Plugin name" placeholderTextColor="#69758c" />
          <TextInput style={[styles.input, styles.codeInput]} value={newPluginCode} onChangeText={setNewPluginCode} multiline autoCapitalize="none" />
          <Pressable style={styles.primary} onPress={addPlugin}><Text style={styles.primaryText}>Create plugin</Text></Pressable>
          <Pressable style={styles.secondary} onPress={importPlugin}><Text style={styles.secondaryText}>Import plugin JSON</Text></Pressable>
          <WebView ref={pluginWebView} source={{ html: '<html><body></body></html>' }} onMessage={onWebMessage} style={styles.hidden} />
        </ScrollView>}
        {tab === 'settings' && <ScrollView style={styles.page}>
          <Text style={styles.title}>Settings</Text>
          <Text style={styles.label}>GitHub fine-grained token</Text><TextInput style={styles.input} value={githubToken} onChangeText={setGithubToken} secureTextEntry placeholder="github_pat_..." placeholderTextColor="#69758c" />
          <Text style={styles.label}>OpenAI-compatible API key</Text><TextInput style={styles.input} value={aiKey} onChangeText={setAiKey} secureTextEntry placeholder="sk-..." placeholderTextColor="#69758c" />
          <Text style={styles.label}>Base URL</Text><TextInput style={styles.input} value={aiBase} onChangeText={setAiBase} autoCapitalize="none" />
          <Text style={styles.label}>Model</Text><TextInput style={styles.input} value={aiModel} onChangeText={setAiModel} autoCapitalize="none" />
          <Text style={styles.label}>CodyX backend URL</Text><TextInput style={styles.input} value={backendUrl} onChangeText={setBackendUrl} autoCapitalize="none" autoCorrect={false} placeholder="http://192.168.1.20:8787" placeholderTextColor="#69758c" />
          <Text style={styles.label}>Collaboration room</Text><TextInput style={styles.input} value={collaborationRoom} onChangeText={setCollaborationRoom} autoCapitalize="none" autoCorrect={false} />
          <Pressable style={styles.primary} onPress={saveSecrets}><Text style={styles.primaryText}>Save settings</Text></Pressable>
          <View style={styles.actionRow}><Pressable style={styles.secondary} onPress={importFile}><Text style={styles.secondaryText}>Import file</Text></Pressable><Pressable style={styles.secondary} onPress={saveFile}><Text style={styles.secondaryText}>Export file</Text></Pressable></View>
        </ScrollView>}
      </View>
      <View style={styles.tabs}>
        <TabButton id="files" label="Files" /><TabButton id="editor" label="Code" /><TabButton id="preview" label="Preview" /><TabButton id="ai" label="AI" /><TabButton id="source" label="Git" /><TabButton id="terminal" label="Shell" /><TabButton id="plugins" label="Plugins" /><TabButton id="settings" label="Settings" />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#090e18' },
  header: { height: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: '#1b2638' },
  logo: { color: '#f4f7ff', fontSize: 20, fontWeight: '900', letterSpacing: 1 },
  logoAccent: { color: '#7c5cff' },
  status: { color: '#607087', fontSize: 9, letterSpacing: 1.5 },
  body: { flex: 1 },
  fill: { flex: 1, backgroundColor: '#0b1220' },
  hidden: { height: 1, width: 1, opacity: 0 },
  page: { flex: 1, padding: 16 },
  title: { color: '#eef3ff', fontSize: 18, fontWeight: '800', marginBottom: 12, marginTop: 4 },
  card: { padding: 14, borderRadius: 12, backgroundColor: '#111a29', borderWidth: 1, borderColor: '#202e43', marginBottom: 8 },
  cardTitle: { color: '#e9effb', fontSize: 15, fontWeight: '700' },
  muted: { color: '#7d8ba1', marginTop: 5, fontSize: 12 },
  row: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#1b2638' },
  rowText: { color: '#ccd6e7', fontSize: 14 },
  prompt: { minHeight: 140, color: '#edf3ff', backgroundColor: '#111a29', borderRadius: 12, borderWidth: 1, borderColor: '#263650', padding: 12, textAlignVertical: 'top' },
  answer: { marginTop: 12, backgroundColor: '#111a29', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#263650' },
  answerText: { color: '#d5deec', lineHeight: 21 },
  pluginCard: { backgroundColor: '#111a29', borderRadius: 12, borderWidth: 1, borderColor: '#263650', padding: 12, marginBottom: 8 },
  input: { height: 46, color: '#edf3ff', backgroundColor: '#111a29', borderRadius: 10, borderWidth: 1, borderColor: '#263650', paddingHorizontal: 12, marginBottom: 10 },
  codeInput: { height: 100, textAlignVertical: 'top', paddingTop: 10, fontFamily: 'monospace' },
  label: { color: '#9daac0', fontSize: 12, marginBottom: 6 },
  primary: { height: 46, alignItems: 'center', justifyContent: 'center', backgroundColor: '#7057ed', borderRadius: 10, marginTop: 8 },
  primaryText: { color: 'white', fontWeight: '800' },
  secondary: { height: 40, alignItems: 'center', justifyContent: 'center', backgroundColor: '#172238', borderRadius: 9, marginTop: 9, paddingHorizontal: 12 },
  secondaryText: { color: '#cbd7ea', fontWeight: '700' },
  actionRow: { flexDirection: 'row', gap: 10 },
  branchStrip: { flexGrow: 0, marginBottom: 10 },
  branchChip: { height: 34, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 17, backgroundColor: '#111a29', borderWidth: 1, borderColor: '#263650', marginRight: 7 },
  activeBranchChip: { backgroundColor: '#7057ed', borderColor: '#7057ed' },
  branchText: { color: '#95a3b8', fontSize: 12 },
  activeBranchText: { color: '#ffffff', fontWeight: '800' },
  terminalPage: { flex: 1, backgroundColor: '#070b12', padding: 10 },
  terminalOutput: { flex: 1 },
  terminalLine: { color: '#b7c2d4', fontFamily: 'monospace', fontSize: 13, lineHeight: 21 },
  terminalCommand: { color: '#9d8aff', marginTop: 6 },
  terminalInputRow: { height: 48, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#202b3d' },
  promptSymbol: { width: 20, color: '#7057ed', fontFamily: 'monospace', fontSize: 16, fontWeight: '800' },
  terminalInput: { flex: 1, color: '#edf3ff', fontFamily: 'monospace', fontSize: 13 },
  tabs: { height: 62, flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#1b2638', backgroundColor: '#0d1421', paddingHorizontal: 3 },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 8, margin: 4 },
  activeTab: { backgroundColor: '#1a2140' },
  tabText: { color: '#6f7d92', fontSize: 10, fontWeight: '700' },
  activeTabText: { color: '#9d8aff' },
});
