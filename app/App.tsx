import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';

type Priority = 'low' | 'normal' | 'high';

interface Todo {
  id: string;
  text: string;
  done: boolean;
  priority: Priority;
  createdAt: number;
  completedAt?: number;
}

type Filter = 'all' | 'active' | 'done';

const STORAGE_KEY = 'vibe.todos.v1';

const PRIORITY_META: Record<Priority, { label: string; color: string }> = {
  high: { label: '高', color: '#ff5c73' },
  normal: { label: '中', color: '#ffb020' },
  low: { label: '低', color: '#3ecf8e' },
};

function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function loadTodos(): Todo[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t: any) => t && typeof t.text === 'string')
      .map((t: any) => ({
        id: String(t.id ?? uid()),
        text: String(t.text),
        done: Boolean(t.done),
        priority: (['low', 'normal', 'high'].includes(t.priority) ? t.priority : 'normal') as Priority,
        createdAt: Number(t.createdAt) || Date.now(),
        completedAt: t.completedAt ? Number(t.completedAt) : undefined,
      }));
  } catch {
    return [];
  }
}

function saveTodos(todos: Todo[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(todos));
  } catch {
    /* ignore quota errors */
  }
}

function App() {
  const [todos, setTodos] = useState<Todo[]>(() => loadTodos());
  const [draft, setDraft] = useState('');
  const [draftPriority, setDraftPriority] = useState<Priority>('normal');
  const [filter, setFilter] = useState<Filter>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [query, setQuery] = useState('');

  const inputRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<HTMLInputElement>(null);

  useEffect(() => saveTodos(todos), [todos]);

  useEffect(() => {
    if (editingId && editRef.current) {
      editRef.current.focus();
      editRef.current.select();
    }
  }, [editingId]);

  function addTodo() {
    const text = draft.trim();
    if (!text) {
      inputRef.current?.focus();
      return;
    }
    setTodos(prev => [
      { id: uid(), text, done: false, priority: draftPriority, createdAt: Date.now() },
      ...prev,
    ]);
    setDraft('');
    setDraftPriority('normal');
    setFilter('all');
    inputRef.current?.focus();
  }

  function toggle(id: string) {
    setTodos(prev =>
      prev.map(t =>
        t.id === id
          ? { ...t, done: !t.done, completedAt: !t.done ? Date.now() : undefined }
          : t,
      ),
    );
  }

  function remove(id: string) {
    setTodos(prev => prev.filter(t => t.id !== id));
    if (editingId === id) setEditingId(null);
  }

  function startEdit(todo: Todo) {
    setEditingId(todo.id);
    setEditingText(todo.text);
  }

  function commitEdit() {
    const text = editingText.trim();
    if (editingId) {
      setTodos(prev =>
        text ? prev.map(t => (t.id === editingId ? { ...t, text } : t)) : prev.filter(t => t.id !== editingId),
      );
    }
    setEditingId(null);
    setEditingText('');
  }

  function clearDone() {
    setTodos(prev => prev.filter(t => !t.done));
  }

  function toggleAll() {
    const allDone = todos.length > 0 && todos.every(t => t.done);
    setTodos(prev =>
      prev.map(t => ({ ...t, done: !allDone, completedAt: !allDone ? Date.now() : undefined })),
    );
  }

  const stats = useMemo(() => {
    const total = todos.length;
    const done = todos.filter(t => t.done).length;
    return { total, done, active: total - done, percent: total ? Math.round((done / total) * 100) : 0 };
  }, [todos]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const order: Record<Priority, number> = { high: 0, normal: 1, low: 2 };
    return todos
      .filter(t => (filter === 'all' ? true : filter === 'done' ? t.done : !t.done))
      .filter(t => (q ? t.text.toLowerCase().includes(q) : true))
      .sort((a, b) => {
        if (a.done !== b.done) return a.done ? 1 : -1;
        if (!a.done && order[a.priority] !== order[b.priority]) return order[a.priority] - order[b.priority];
        return b.createdAt - a.createdAt;
      });
  }, [todos, filter, query]);

  const allDone = todos.length > 0 && todos.every(t => t.done);

  return (
    <div className="page">
      <div className="glow glow-a" />
      <div className="glow glow-b" />

      <main className="card">
        <header className="head">
          <div>
            <h1>
              待办清单 <span className="dot">·</span>
            </h1>
            <p className="subtitle">
              {stats.total === 0
                ? '今天想完成点什么？'
                : stats.active === 0
                ? '全部完成，收工！🎉'
                : `还有 ${stats.active} 项待完成`}
            </p>
          </div>
          <div className="ring" style={{ ['--p' as any]: stats.percent }}>
            <span>{stats.percent}%</span>
          </div>
        </header>

        <div className="composer">
          <input
            ref={inputRef}
            className="input"
            value={draft}
            placeholder="添加一项待办，回车确认…"
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') addTodo();
            }}
            aria-label="新待办"
          />
          <div className="priorities" role="group" aria-label="优先级">
            {(['high', 'normal', 'low'] as Priority[]).map(p => (
              <button
                key={p}
                type="button"
                className={'pri' + (draftPriority === p ? ' active' : '')}
                style={{ ['--c' as any]: PRIORITY_META[p].color }}
                onClick={() => setDraftPriority(p)}
                title={`优先级：${PRIORITY_META[p].label}`}
              >
                <i />
                {PRIORITY_META[p].label}
              </button>
            ))}
          </div>
          <button className="add" onClick={addTodo} aria-label="添加">
            +
          </button>
        </div>

        <div className="toolbar">
          <div className="tabs">
            {([
              ['all', '全部', stats.total],
              ['active', '进行中', stats.active],
              ['done', '已完成', stats.done],
            ] as [Filter, string, number][]).map(([k, label, n]) => (
              <button
                key={k}
                className={'tab' + (filter === k ? ' active' : '')}
                onClick={() => setFilter(k)}
              >
                {label}
                <em>{n}</em>
              </button>
            ))}
          </div>

          <div className="tools">
            {todos.length > 0 && (
              <input
                className="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="搜索…"
                aria-label="搜索待办"
              />
            )}
            <button className="ghost" onClick={toggleAll} disabled={!todos.length}>
              {allDone ? '全部取消' : '全部完成'}
            </button>
            <button className="ghost danger" onClick={clearDone} disabled={!stats.done}>
              清除已完成
            </button>
          </div>
        </div>

        <ul className="list">
          {visible.map(todo => (
            <li
              key={todo.id}
              className={'item' + (todo.done ? ' done' : '')}
              style={{ ['--c' as any]: PRIORITY_META[todo.priority].color }}
            >
              <button
                className={'check' + (todo.done ? ' on' : '')}
                onClick={() => toggle(todo.id)}
                aria-label={todo.done ? '标记为未完成' : '标记为完成'}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M4 12.5l5 5L20 6.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>

              {editingId === todo.id ? (
                <input
                  ref={editRef}
                  className="edit"
                  value={editingText}
                  onChange={e => setEditingText(e.target.value)}
                  onBlur={commitEdit}
                  onKeyDown={e => {
                    if (e.key === 'Enter') commitEdit();
                    if (e.key === 'Escape') {
                      setEditingId(null);
                      setEditingText('');
                    }
                  }}
                />
              ) : (
                <span className="text" onDoubleClick={() => startEdit(todo)} title="双击编辑">
                  {todo.text}
                </span>
              )}

              <span className="badge">{PRIORITY_META[todo.priority].label}</span>

              <div className="actions">
                <button className="icon" onClick={() => startEdit(todo)} title="编辑">
                  ✎
                </button>
                <button className="icon del" onClick={() => remove(todo.id)} title="删除">
                  ✕
                </button>
              </div>
            </li>
          ))}
        </ul>

        {visible.length === 0 && (
          <div className="empty">
            <div className="empty-mark">✓</div>
            <p>
              {todos.length === 0
                ? '列表空空如也，先添加第一条吧'
                : query.trim()
                ? '没有匹配的待办'
                : filter === 'done'
                ? '还没有完成的事项'
                : '进行中的事项都清空了'}
            </p>
          </div>
        )}

        <footer className="foot">
          <span>双击文字可编辑</span>
          <span className="sep">·</span>
          <span>{stats.done}/{stats.total} 已完成</span>
        </footer>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
