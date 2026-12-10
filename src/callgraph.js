/**
 * 函数级调用图（零依赖、确定性、词法启发式）。
 *
 * 从已索引的符号行范围与源码文本中提取调用点，并解析到仓库内唯一的
 * 函数/方法定义，产出独立的 `calls` 数组。它与文件级 `edges` 完全隔离：
 * 现有依赖图消费者（PageRank、环检测、影响面、层检查、未解析 import
 * 审计、Wiki 指纹）都不读取 `calls`，因此引入调用图不会污染既有语义。
 *
 * 诚实边界（与项目"不猜测"纪律一致）：
 * - 不做完整 AST/类型推断；目标是"同名符号在仓库内唯一"时才归因。
 * - 本文件有唯一同名定义时优先本地，跨文件只有唯一候选才建边；
 *   0 个或多个候选一律不建边（歧义不猜）。
 * - 同名方法在多个类/文件中出现时，用调用点的限定符（`this`/`super`
 *   按调用方所在类的 parent，类名或经 `new Foo()`/类型标注推断的变量类型）
 *   收窄候选；`this.method()`/`super.method()` 在本类无定义时沿轻量继承链
 *   按最近类解析（`super` 从父类开始），收窄无果时保持原候选集合（宁漏不错）。
 * - 裸调用还可用已有文件级依赖边的显式导入绑定（含 `foo as bar` 本地别名）
 *   按目标文件收窄；限定调用按 receiver 类型对应的类定义文件收窄。导入
 *   指向 barrel 时，只有再导出链解析出唯一来源才延伸到真实定义文件；通配
 *   导入与多来源再导出没有本地绑定证据，不参与收窄。
 * - 构造调用归因：没有任何函数/方法定义的裸 `Foo()`（含 JS `new Foo()`，
 *   提取层记录的被调名都是 `Foo`）在仓库存在同名 class 时归因到类符号本身，
 *   边语义是"实例化该类"。类定义唯一、或经本地优先/导入绑定收窄到唯一才
 *   建边；多个类候选无法收窄时计入 ambiguous，不猜测。
 * - 注释与字符串被遮蔽；定义行上的签名括号被排除。Python 关键字（`in`/
 *   `is`/`not` 等）后的括号不是调用；按语言过滤，不影响 JS 同名合法函数。
 * - Shell 的 heredoc 内容整段屏蔽：内嵌 Python/JSON 不是 Shell 调用，避免
 *   制造虚假调用点。
 * - 已知外部 API 分流按语言匹配：Python 内置函数、内置/标准库方法、标准库
 *   类型与 fixture receiver 只在仓库无同名**符号**（含 class/type）时计为
 *   external，不建边也不假装覆盖。
 * - 导入来源证明：非相对导入若被索引解析器判为"不指向任何被索引文件"
 *   （该行没有依赖边），且 specifier 顶层名不是仓库里的包，则其绑定名
 *   （含 `as` 别名与模块对象 receiver）在本文件里就是索引外绑定，计为
 *   external；相对导入与仓库内包名一律不这样判定。
 * - 赋值来源证明：receiver 在**本作用域**（函数/方法 → 所属类 → 模块顶层）
 *   里恰好赋值一次、且右侧是已知外部生产者（`_TOKEN_RE = re.compile(...)`、
 *    `loader = SourceFileLoader(...)`、`match = re.match(...)`）时，其方法/
 *   属性调用计为 external。生产者根名命中仓库任何符号、同作用域多次赋值、
 *   同名形参遮蔽、或动态生产者（`require`/`importlib`/`functools`）时一律
 *   不判外部。`import x` 绑定的模块对象同理（见 import-provenance）。
 * - 因此这是召回受限、精度优先的调用图，回答"谁调用了这个函数 /
 *   它调用了谁"，而非完备的静态调用分析。
 */

import { buildExternalImports } from './import-provenance.js'
import { buildReexportMaps, exportedNamesByFile, resolveReexportOrigins } from './reexports.js'
import { shellScan } from './symbols.js'

/**
 * 单文件最多记录的调用点（超限截断，extractCalls 返回 callSitesTruncated
 * 标记、索引记 files[].callSitesTruncated 披露）。500 会静默吞掉真实大
 * 文件的调用图（本仓库 src/symbols.js 8750 行、AITester 3477 行的实验
 * 脚本都在 500 处被截），4000 覆盖已观察的全部真实仓库文件（三语料最
 * 大单文件站点数远低于此）；词法扫描成本与站点数线性，全库另有
 * MAX_CALL_EDGES_TOTAL 兜底层。
 */
export const MAX_CALL_SITES_PER_FILE = 4000

/**
 * 全库最多**保留**的调用边（超限后进入计数模式：继续裁决其余站点、
 * 不再存边，edgesDropped 披露上限外另弃的边数，stats.callsTruncated
 * 报告截断）。20000 会吞掉最大真实语料的近三分之一边——AITester
 * （1000 文件）真实归因 29,554 条边，旧上限直接丢弃 9,554 条真边且
 * 截断尾部的 unresolved/ambiguous/external 一并漏计；50000 覆盖三语料
 * 并留约 70% 余量。覆盖率优先于提前退出的省时（裁决成本本就以
 * callSites 总数为界）。
 */
export const MAX_CALL_EDGES_TOTAL = 50000

/** 单次查询返回的最大调用边数。 */
export const MAX_CALL_EDGES_PER_QUERY = 20

/** 单次查询最多展开的匹配符号数。 */
export const MAX_QUERY_SYMBOLS = 5

/** 继承链回溯的最大深度（防御异常/循环继承）。 */
const MAX_INHERIT_DEPTH = 8

/**
 * 已知外部模块/全局对象：作为 receiver 时其方法调用不可能是本仓库符号。
 * 仅用于把"正确不建边"的外部调用从 unresolved 中诚实分流。
 */
const EXTERNAL_RECEIVERS = new Set([
  'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Date',
  'RegExp', 'Promise', 'Error', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Symbol',
  'BigInt', 'Reflect', 'Proxy', 'Intl', 'console', 'process', 'require',
  'globalThis', 'window', 'document', 'fs', 'path', 'os', 'assert', 'nodefs',
  'crypto', 'util', 'sys', 'net', 'http', 'ArrayBuffer', 'Uint8Array',
])

/** 无 receiver 的已知全局函数/构造器（含 ES 内置集合与 Node 全局）。 */
const EXTERNAL_GLOBALS = new Set([
  'Number', 'String', 'Boolean', 'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'BigInt', 'Symbol', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
  'queueMicrotask', 'encodeURIComponent', 'decodeURIComponent', 'Array', 'Object',
  'Date', 'Math', 'JSON', 'RegExp', 'Error', 'Promise', 'console', 'process',
  // ES 集合与异步原语：new Set()/new Map()/new AbortController() 不可能指向本仓库
  'Map', 'Set', 'WeakMap', 'WeakSet', 'AbortController', 'AbortSignal',
  'Iterator', 'Generator', 'AsyncGenerator', 'FinalizationRegistry', 'WeakRef',
  // 类型化数组与缓冲
  'ArrayBuffer', 'SharedArrayBuffer', 'Uint8Array', 'Uint8ClampedArray',
  'Int8Array', 'Uint16Array', 'Int16Array', 'Uint32Array', 'Int32Array',
  'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'DataView',
  // Web API（jsdom/浏览器与 Node 18+ 的全局）
  'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'Headers', 'Request',
  'Response', 'FormData', 'Blob', 'File', 'Event', 'CustomEvent', 'EventTarget',
  'DOMException', 'structuredClone', 'atob', 'btoa', 'performance',
  'fetch', 'Reflect', 'Proxy', 'Intl',
  // Node 全局
  'Buffer',
])

/**
 * 内置原型方法名：仅在**本仓库没有该名字的任何定义**时才判为外部调用，
 * 因此不会把本仓库自己写的 `get`/`has`/`push` 误标为外部。
 */
const EXTERNAL_METHODS = new Set([
  'map', 'filter', 'forEach', 'reduce', 'reduceRight', 'some', 'every', 'find',
  'findIndex', 'includes', 'indexOf', 'lastIndexOf', 'join', 'slice', 'splice',
  'sort', 'reverse', 'push', 'pop', 'shift', 'unshift', 'concat', 'flat', 'flatMap',
  'trim', 'trimStart', 'trimEnd', 'split', 'replace', 'replaceAll', 'startsWith',
  'endsWith', 'toLowerCase', 'toUpperCase', 'localeCompare', 'match', 'matchAll',
  'search', 'charAt', 'charCodeAt', 'substring', 'substr', 'padStart', 'padEnd',
  'exec', 'test', 'has', 'get', 'set', 'add', 'delete', 'clear', 'values', 'keys',
  'entries', 'click', 'focus', 'blur', 'getAttribute', 'setAttribute',
  'querySelector', 'querySelectorAll', 'dispatchEvent', 'addEventListener',
  'removeEventListener', 'scrollIntoView', 'toISOString', 'getTime', 'bind',
  'call', 'apply', 'then', 'catch', 'finally', 'resolve', 'reject',
])

/**
 * Python 内置函数/构造器：只在仓库没有任何同名定义时算外部调用。
 * 这些名字不可能指向本仓库符号，从"未解析"分流到"已知外部"是诚实的，
 * 不建任何边。
 */
const PYTHON_BUILTINS = new Set([
  'abs', 'aiter', 'all', 'anext', 'any', 'ascii', 'bin', 'bool', 'breakpoint',
  'bytearray', 'bytes', 'callable', 'chr', 'classmethod', 'compile', 'complex',
  'delattr', 'dict', 'dir', 'divmod', 'enumerate', 'eval', 'exec', 'filter',
  'float', 'format', 'frozenset', 'getattr', 'globals', 'hasattr', 'hash',
  'help', 'hex', 'id', 'input', 'int', 'isinstance', 'issubclass', 'iter',
  'len', 'list', 'locals', 'map', 'max', 'memoryview', 'min', 'next', 'object',
  'oct', 'open', 'ord', 'pow', 'print', 'property', 'range', 'repr', 'reversed',
  'round', 'set', 'setattr', 'slice', 'sorted', 'staticmethod', 'str', 'sum',
  'super', 'tuple', 'type', 'vars', 'zip', '__import__',
])

/**
 * Python 标准库模块与测试 fixture 名：作为 receiver 时其成员调用不可能是
 * 本仓库符号。只收录确定的模块/框架注入名，普通局部变量（如 path/lines）
 * 不在此列，避免把用户对象误判为外部。
 */
const PYTHON_MODULE_RECEIVERS = new Set([
  'argparse', 'ast', 'asyncio', 'base64', 'binascii', 'bisect', 'bz2',
  'caplog', 'capsys', 'cmath', 'collections', 'configparser', 'contextlib',
  'copy', 'csv', 'dataclasses', 'datetime', 'decimal', 'difflib', 'email',
  'enum', 'errno', 'fractions', 'functools', 'gc', 'gettext', 'glob', 'gzip',
  'hashlib', 'heapq', 'hmac', 'html', 'http', 'inspect', 'io', 'itertools',
  'json', 'logging', 'lzma', 'math', 'monkeypatch', 'multiprocessing', 'numpy',
  'operator', 'os', 'pandas', 'pathlib', 'pickle', 'platform', 'pprint',
  'pytest', 'queue', 'random', 're', 'requests', 'select', 'secrets', 'shutil',
  'signal', 'socket', 'sqlite3', 'statistics', 'string', 'struct', 'subprocess',
  'sys', 'tarfile', 'tempfile', 'textwrap', 'threading', 'time', 'traceback',
  'types', 'typing', 'unittest', 'urllib', 'uuid', 'warnings', 'xml', 'zipfile',
  // 真实仓库里高频、且成员名永远不指向本仓库的模块对象
  'importlib', 'click', 'typer', 'yaml', 'httpx', 'tomllib', 'mock',
])

/**
 * Python 内置/标准库/测试框架方法名：真实仓库中 `lines.append()`、
 * `path.write_text()`、`pytest.mark.parametrize()` 等调用点占未解析的大头，
 * 但它们不可能指向本仓库定义。只在仓库**没有任何同名定义**时归入 external，
 * 与既有的 JS 原型方法白名单同样保守：本地定义的同名方法绝不误标。
 */
const PYTHON_BUILTIN_METHODS = new Set([
  // 容器与序列（含 dict 视图/集合增删，这些名字在真实仓库里几乎总是内置方法）
  'append', 'extend', 'insert', 'remove', 'pop', 'clear', 'copy', 'count',
  'index', 'reverse', 'sort', 'setdefault', 'popitem', 'fromkeys',
  'items', 'keys', 'values', 'get', 'update', 'add', 'discard', 'union',
  'intersection', 'difference', 'issubset', 'issuperset',
  // 字符串/字节
  'strip', 'lstrip', 'rstrip', 'join', 'split', 'rsplit', 'splitlines', 'startswith',
  'endswith', 'replace', 'find', 'rfind', 'lower', 'upper', 'casefold',
  'title', 'capitalize', 'encode', 'decode', 'isdigit', 'isalpha',
  'isalnum', 'isspace', 'zfill', 'center', 'ljust', 'rjust', 'partition',
  'rpartition', 'translate', 'removeprefix', 'removesuffix', 'isupper',
  'format',
  'islower', 'istitle', 'isnumeric', 'isdecimal', 'isidentifier', 'isprintable',
  // pathlib / 文件与哈希
  'write_text', 'read_text', 'write_bytes', 'read_bytes', 'exists',
  'is_file', 'is_dir', 'resolve', 'rglob', 'glob', 'iterdir', 'mkdir',
  'rmdir', 'unlink', 'rename', 'as_posix', 'relative_to', 'with_suffix',
  'with_name', 'hexdigest', 'digest', 'expanduser', 'is_absolute', 'stat',
  'touch', 'stem', 'suffix', 'suffixes', 'parts', 'parents', 'samefile',
  'as_uri', 'readlink', 'lstat',
  // datetime / 时间戳
  'strftime', 'strptime', 'timestamp', 'fromisoformat', 'utcoffset', 'isoformat',
  // re.Match 对象（receiver 几乎总是 match/m/end_match 变量）
  'groups', 'span', 'groupdict', 'expand', 'start',
  // re.Pattern 编译对象（`WE_VB.finditer(...)`；模块级 `re.findall` 已由模块表覆盖）
  'finditer', 'findall', 'fullmatch',
  // logging LogRecord / argparse / threading / collections.Counter
  'getMessage', 'add_parser', 'add_argument_group',
  'add_mutually_exclusive_group', 'is_alive', 'most_common', 'elements',
  // importlib.abc.Loader 协议（`spec.loader.exec_module(mod)` 动态加载，
  // 仓库实现自定义 Loader 时 def exec_module 由 knownNames 优先拦截）
  'exec_module', 'create_module', 'load_module',
  // argparse / pytest / unittest / logging / functools 等框架 API
  'add_argument', 'parametrize', 'assertEqual', 'MagicMock', 'CliRunner',
  'patch', 'killpg', 'getpgid', 'setLevel', 'addHandler', 'removeHandler',
  'setFormatter', 'cache_clear', 'cache_info',
  // unittest/mock 断言族：TestCase 子类里成百上千条，且永远不指向本仓库
  'assertIn', 'assertNotIn', 'assertIs', 'assertIsNot', 'assertIsNone',
  'assertIsNotNone', 'assertRaises', 'assertRaisesRegex', 'assertTrue',
  'assertFalse', 'assertGreater', 'assertLess', 'assertGreaterEqual',
  'assertLessEqual', 'assertAlmostEqual', 'assertNotEqual', 'assertRegex',
  'assertNotRegex', 'assertCountEqual', 'assertListEqual', 'assertDictEqual',
  'assertSetEqual', 'assertTupleEqual', 'assertMultiLineEqual',
  'assertLogs', 'assertWarns', 'assert_called', 'assert_called_once',
  'assert_called_with', 'assert_called_once_with', 'assert_not_called',
  'assert_any_call', 'assert_has_calls', 'assert_not_awaited',
  'assert_awaited', 'assert_awaited_once', 'assert_awaited_with',
  // logging 级别方法：logger 变量在仓库里通常没有本地类型证据
  'debug', 'info', 'warning', 'error', 'critical', 'exception',
])

/**
 * 框架属性生成器：receiver 是框架运行期提供的对象（不是导入的模块），
 * 其成员调用属于框架 API。`mark` 即 pytest 的 `MarkGenerator`——
 * `pytest.mark.skipif(...)`/`pytest.mark.custom(...)` 都不是仓库定义。
 * 与模块表不同：这类名字常被普通变量使用，必须仓库内无同名符号
 * （knownNames 优先）才判外部。
 */
const FRAMEWORK_PROPERTY_RECEIVERS = new Set(['mark'])

/**
 * pydantic BaseModel 的模型族方法。receiver 是仓库内类（knownNames 命中）
 * 且方法名属于该族、仓库内又没有同名方法定义（knownNames 已经优先拦截）
 * 时，方法只能继承自外部基类 pydantic.BaseModel，计 external 而不是
 * 召回缺口。
 */
const PYDANTIC_MODEL_METHODS = new Set([
  'model_validate', 'model_validate_json', 'model_dump', 'model_dump_json',
  'model_json_schema', 'model_construct', 'model_copy', 'model_fields',
])

/**
 * Python 标准库类型/异常构造器：与内置方法同样只在无同名仓库符号时归入
 * external。类名守卫必须覆盖 class 等非 callable 符号，否则本地定义的
 * `class Path` 会被误判为外部 API。
 */
const PYTHON_STDLIB_TYPES = new Set([
  'Path', 'PurePath', 'PosixPath', 'WindowsPath', 'PurePosixPath', 'PureWindowsPath',
  'Counter', 'defaultdict', 'OrderedDict', 'deque', 'namedtuple', 'ChainMap',
  'SystemExit', 'KeyboardInterrupt', 'RuntimeError', 'ValueError', 'TypeError',
  'KeyError', 'IndexError', 'AttributeError', 'OSError', 'IOError',
  'FileNotFoundError', 'StopIteration', 'AssertionError', 'NotImplementedError',
  'SimpleNamespace', 'Enum', 'IntEnum', 'Flag', 'Decimal', 'Fraction', 'UUID',
  'datetime', 'date', 'time', 'timedelta', 'timezone', 'ByteBuffer', 'MemoryView',
  // Python 内置异常家族（builtins 模块）：`raise ImportError(...)` 之类构造
  // 调用不指向仓库定义；仓库内同名类仍由 knownNames 优先拦截
  'BaseException', 'Exception', 'ImportError', 'ModuleNotFoundError',
  'ConnectionError', 'ConnectionRefusedError', 'ConnectionResetError',
  'ConnectionAbortedError', 'TimeoutError', 'UnicodeDecodeError',
  'UnicodeEncodeError', 'UnicodeError', 'RecursionError', 'MemoryError',
  'OverflowError', 'ZeroDivisionError', 'FloatingPointError', 'ArithmeticError',
  'LookupError', 'FileExistsError', 'IsADirectoryError', 'NotADirectoryError',
  'PermissionError', 'ProcessLookupError', 'ChildProcessError',
  'BrokenPipeError', 'InterruptedError', 'BlockingIOError', 'EnvironmentError',
  'EOFError', 'SyntaxError', 'IndentationError', 'SystemError', 'GeneratorExit',
  'NotImplemented', 'StopAsyncIteration', 'Warning', 'UserWarning',
  'DeprecationWarning', 'FutureWarning', 'RuntimeWarning', 'SyntaxWarning',
  'UnicodeWarning', 'PendingDeprecationWarning', 'ResourceWarning',
])

/**
 * Python 关键字/运算符：它们后面的 `(` 是表达式而非函数调用。
 * 只按语言生效，避免误伤 JS 中用户定义的 `not()`/`is()` 等合法函数。
 */
const PYTHON_NON_CALL_KEYWORDS = new Set([
  'and', 'as', 'assert', 'del', 'from', 'global', 'in', 'is', 'nonlocal',
  'not', 'or', 'pass', 'raise',
])

/**
 * 把一条 unresolved 调用点写入诊断收集器（仅诊断脚本传入数组）。
 * 索引路径传 null，函数立即返回，调用点本身不做分支。
 * @param {Array<object>|null} diagnostics - 收集器或 null。
 * @param {{path:string, lang?:string}} file - 当前索引文件条目。
 * @param {{line:number, name:string, receiver?:string}} site - 调用点。
 * @returns {void}
 */
function recordUnresolved(diagnostics, file, site) {
  if (!Array.isArray(diagnostics)) return
  diagnostics.push({
    path: file.path,
    line: site.line,
    name: site.name,
    receiver: site.receiver ?? '',
    lang: file.lang ?? '',
  })
}

/** 能作为调用发起者/目标的函数类符号种类。 */
const CALLABLE_KINDS = new Set(['function', 'method'])

/** 可作为"作用域"的符号种类：函数/方法（精确匹配）与类（类体属性）。 */
export const SCOPE_KINDS = new Set(['function', 'method', 'class'])

/** 赋值来源推断支持的语言：仅覆盖 Python 与 JS/TS 的高置信赋值语法。 */
const ORIGIN_LANGS = new Set(['python', 'javascript', 'typescript'])

/**
 * 动态生产者的根名：这些调用返回的对象类型取决于运行期参数
 * （`require(动态路径)`、`importlib.import_module(...)`、`functools.partial(...)`
 * 可能包装仓库内模块/函数），因此不能据此判定 receiver 来自索引之外。
 */
const DYNAMIC_PRODUCER_ROOTS = new Set([
  'require', 'importlib', '__import__', 'getattr', 'setattr', 'vars', 'globals',
  'locals', 'eval', 'exec', 'functools', 'copy', 'deepcopy', 'pickle',
])

/** 卡片调用图可展开的符号种类：函数/方法外，类展开其实例化（构造）入边。 */
const EXPANDABLE_KINDS = new Set([...CALLABLE_KINDS, 'class'])

/**
 * 高频控制流/声明关键字：它们后面的 `(` 不是用户函数调用。
 * 仅做粗过滤（漏掉的关键字因解析阶段要求"命中真实定义"也不会建边）。
 */
const NON_CALL_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'throw', 'do', 'else',
  'function', 'def', 'class', 'new', 'typeof', 'instanceof', 'void', 'delete',
  'await', 'yield', 'super', 'async', 'try', 'finally', 'with', 'case',
  'match', 'when', 'elif', 'except', 'lambda', 'import', 'export', 'require',
])

/**
 * 使用嵌套块注释语义的语言（Swift 的块注释按规范可嵌套：内层的
 * 斜杠星号也开始一层注释，需要等层数配平才结束）。其余 C 风格语言
 * （JS/TS/Java/C/C#/Go 等）的块注释在第一个星号斜杠就结束，按深度
 * 计数会把注释里举例用的斜杠星号当成嵌套开头，从而吞掉注释结束后
 * 的真实代码。
 */
const NESTED_BLOCK_COMMENT_LANGS = new Set(['swift'])

/**
 * 以 `#` 为行注释的语言。Python 的词法里字符串外的 `#` 无条件开始注释
 * （`foo#bar` 中 `#` 也是注释）；其余语言要求 `#` 前是行首或空白
 * （Ruby/PHP 的 `a#b` 不是注释）。PHP 需排除 `#[`（PHP 8 属性语法）。
 */
const HASH_COMMENT_LANGS = new Set([
  'python', 'gdscript', 'php', 'ruby', 'elixir', 'r', 'julia', 'nim', 'nix',
  'powershell', 'hcl', 'perl', 'tcl',
])

/** 支持正则字面量（`/…/`）的语言；其余语言的 `/` 一律按除法处理。 */
const REGEX_LITERAL_LANGS = new Set(['javascript', 'typescript', 'jsx', 'tsx', 'mjs', 'cjs'])

/**
 * 判定 `/` 是否开启正则字面量而非除法：前一个有效字符处于表达式
 * 起点位置（行首，或 `= ( [ { , ; ! & | ? < > + - * % ^ ~ :` 之一，
 * 或 `return` 等关键字尾部）。除号的两端 always 是操作数（标识符/
 * 字面量/`)`/`]`），不会命中这些位置。保守只认最常见的正则位置；
 * 误判的最坏后果是多遮一段到下一个 `/`，把除法两侧当代码漏掉，
 * 远好过把正则里的 `\b(?:` 当成 `b()` 调用点。
 * @param {string} line - 当前行已输出的遮蔽串（判其末尾形态）。
 * @returns {boolean} 判为正则字面量起点为 true。
 */
function isRegexLiteralStart(line) {
  const trimmed = line.trim()
  if (trimmed === '') return true
  const last = trimmed[trimmed.length - 1]
  if (/[=([{,;!&|?<>+\-*%^~:]/.test(last)) return true
  return /\breturn\s*$/.test(trimmed)
}

/**
 * 遮蔽状态机的共享状态（模式块注释深度/三引号字符/正则字符类）。 */
class MaskState {
  /** @param {string} mode - 初始模式（code）。 */
  constructor(mode) {
    /** code | line | block | single | double | backtick | triple | regex */
    this.mode = mode
    this.blockDepth = 0
    this.tripleQuote = ''
    /** 正则字面量内是否处于字符类 `[...]`（字符类内的 `/` 不闭合正则） */
    this.regexClass = false
  }
}

/**
 * 正则字面量内字符遮蔽：消费到配对的 `/`（字符类内的 `/` 不闭合），
 * 转义序列连遮两字符。遮蔽正则体避免 `\b(?:` 被调用点提取当作
 * `b()` 调用（本仓库 symbols.js 自身即有 12+ 处此类噪声）。
 * @param {string} ch - 当前字符。
 * @param {string} next - 下一字符。
 * @param {string} line - 当前行（遮蔽侧）。
 * @param {MaskState} st - 状态（写入侧）。
 * @returns {{line:string, skip:number}} 新行与额外消耗的字符数。
 */
function maskRegexChar(ch, next, line, st) {
  if (ch === '\\') return { line: line + '  ', skip: 1 }
  if (st.regexClass) {
    if (ch === ']') st.regexClass = false
    return { line: line + ' ', skip: 0 }
  }
  if (ch === '[') {
    st.regexClass = true
    return { line: line + ' ', skip: 0 }
  }
  if (ch === '/') {
    st.mode = 'code'
    st.regexClass = false
    return { line: line + ' ', skip: 0 }
  }
  return { line: line + ' ', skip: 0 }
}

/**
 * 块注释内字符遮蔽：嵌套注释语言（Swift）把内层 `/*` 计入深度，其余
 * 语言第一个 `*/` 就结束注释，否则注释里出现的 `/*` 会吞掉后续真实代码。
 * @param {string} ch - 当前字符。
 * @param {string} next - 下一字符。
 * @param {string} line - 当前行（遮蔽侧）。
 * @param {MaskState} st - 状态（写入侧）。
 * @param {boolean} nestedBlock - 是否嵌套块注释语言。
 * @returns {{line:string, skip:number}} 新行与额外消耗的字符数。
 */
function maskBlockChar(ch, next, line, st, nestedBlock) {
  if (nestedBlock && ch === '/' && next === '*') {
    st.blockDepth += 1
    return { line: line + '  ', skip: 1 }
  }
  if (ch === '*' && next === '/') {
    if (!nestedBlock || st.blockDepth <= 1) st.mode = 'code'
    else st.blockDepth -= 1
    return { line: line + '  ', skip: 1 }
  }
  return { line: line + ' ', skip: 0 }
}

/**
 * 三引号字符串内字符遮蔽（Python docstring 的主要载体）：转义引号不参与
 * 闭合判定（`"""a\"""b"""` 里 `\"` 是转义引号字符，其后的 `""` 不足三引号）；
 * 行尾反斜杠不吞换行，保持行数不变量。
 * @param {string} ch - 当前字符。
 * @param {string} next - 下一字符。
 * @param {string} line - 当前行（遮蔽侧）。
 * @param {MaskState} st - 状态（写入侧）。
 * @param {string} text - 源码全文。
 * @param {number} i - 当前字符下标。
 * @returns {{line:string, skip:number}} 新行与额外消耗的字符数。
 */
function maskTripleChar(ch, next, line, st, text, i) {
  if (ch === '\\' && next !== '\n') return { line: line + '  ', skip: 1 }
  if (ch === st.tripleQuote && next === st.tripleQuote && text[i + 2] === st.tripleQuote) {
    st.mode = 'code'
    st.tripleQuote = ''
    return { line: line + '   ', skip: 2 }
  }
  return { line: line + ' ', skip: 0 }
}

/**
 * 单/双引号与反引号模板内字符遮蔽：转义只吞掉被转义的字符；行尾反斜杠
 * 不能连换行一起吞掉，否则遮蔽结果比源码少一行，之后所有行号都会偏移
 * （真实仓库里 `"""\` 就踩过这个坑）。
 * @param {string} ch - 当前字符。
 * @param {string} next - 下一字符。
 * @param {string} line - 当前行（遮蔽侧）。
 * @param {MaskState} st - 状态（写入侧）。
 * @returns {{line:string, skip:number}} 新行与额外消耗的字符数。
 */
function maskQuotedChar(ch, next, line, st) {
  const quote = st.mode === 'single' ? '\'' : st.mode === 'double' ? '"' : '`'
  if (ch === '\\' && next !== '\n') return { line: line + '  ', skip: 1 }
  if (ch === quote) {
    st.mode = 'code'
    return { line: line + ' ', skip: 0 }
  }
  return { line: line + ' ', skip: 0 }
}

/**
 * `#` 行注释分流：Python 无条件；其余 `#` 注释语言要求前置空白且排除
 * PHP 属性 `#[`；非 `#` 语言（JS/TS 私有字段等）仅行首。
 * @param {string} ch - 当前字符。
 * @param {string} next - 下一字符。
 * @param {string} line - 当前行（遮蔽侧）。
 * @param {string} lang - 语言 id。
 * @returns {boolean} 起注释返回 true。
 */
function isHashCommentStart(ch, next, line, lang) {
  if (ch !== '#') return false
  const leads = line.trim() === '' || /\s$/.test(line)
  return lang === 'python'
    || (HASH_COMMENT_LANGS.has(lang) && leads && next !== '[')
    || (!HASH_COMMENT_LANGS.has(lang) && line.trim() === '')
}

/**
 * code 模式字符分流：`//`/`/*` 起注释、`#` 按语言分流（isHashCommentStart）、
 * 三引号（优先于单引号：`"""` 是跨行字符串，不能按两次空字符串处理）
 * 与普通引号开合。
 * @param {string} ch - 当前字符。
 * @param {string} next - 下一字符。
 * @param {string} line - 当前行（遮蔽侧）。
 * @param {MaskState} st - 状态（写入侧）。
 * @param {string} lang - 语言 id。
 * @param {string} text - 源码全文。
 * @param {number} i - 当前字符下标。
 * @returns {{line:string, skip:number}|null} 命中分流返回新行与额外消耗字符数；null 为普通字符。
 */
function maskCodeChar(ch, next, line, st, lang, text, i) {
  if (ch === '/' && next === '/') {
    st.mode = 'line'
    return { line: line + '  ', skip: 1 }
  }
  if (ch === '/' && next === '*') {
    st.mode = 'block'
    st.blockDepth = 1
    return { line: line + '  ', skip: 1 }
  }
  if (isHashCommentStart(ch, next, line, lang)) {
    st.mode = 'line'
    return { line: line + ' ', skip: 0 }
  }
  const triple = tripleQuoteStart(ch, next, text, i)
  if (triple) {
    st.mode = 'triple'
    st.tripleQuote = triple
    return { line: line + '   ', skip: 2 }
  }
  if (ch === '\'' || ch === '"' || ch === '`') {
    st.mode = ch === '\'' ? 'single' : ch === '"' ? 'double' : 'backtick'
    return { line: line + ' ', skip: 0 }
  }
  // 正则字面量：`/` 前处于表达式起点（且不是 // 或 /* 注释）
  if (ch === '/' && REGEX_LITERAL_LANGS.has(lang) && isRegexLiteralStart(line)) {
    st.mode = 'regex'
    st.regexClass = false
    return { line: line + ' ', skip: 0 }
  }
  return null
}

/**
 * 判定三引号字符串起点（Python `"""`/`'''`）：连续三个相同引号。
 * @param {string} ch - 当前字符。
 * @param {string} next - 下一字符。
 * @param {string} text - 源码全文。
 * @param {number} i - 当前下标。
 * @returns {string|null} 引号字符；非三引号起点返回 null。
 */
function tripleQuoteStart(ch, next, text, i) {
  if ((ch === '"' || ch === '\'') && next === ch && text[i + 2] === ch) return ch
  return null
}

/**
 * 遮蔽注释与字符串内容（保持字符位置与换行，便于按行号扫描）。
 * 支持 `//`、块注释、`#` 行注释（按语言分流：`#` 注释语言的尾随注释
 * 也屏蔽，JS/TS 仅行首以免误伤私有字段 `#x`）、单/双引号与反引号模板
 * （含转义），以及 Python 的三引号字符串（`"""…"""` / `'''…'''`，可
 * 跨行，含转义引号）。
 *
 * 三引号是 docstring 的主要载体：不遮蔽就会把文档示例里的 `foo()`、
 * `pool.acquire()` 当成真实调用点，既虚增调用数，也会在示例名与仓库符号
 * 同名时造出假边。三引号字符串从开头直到配对的三个引号都按内容遮掉。
 * 模式分发（v0.342）拆为 maskBlockChar / maskTripleChar /
 * maskQuotedChar / maskRegexChar / maskCodeChar，状态经 MaskState 传递。
 * 正则字面量（v68 起）在 JS/TS 按表达式起点位置识别，遮蔽正则体。
 * @param {string} text - 源码全文。
 * @param {string} [lang] - 语言 id（用于注释语义分流；shell 不走本函数）。
 * @returns {string[]} 与源码行等长的遮蔽后行数组（遮蔽字符替换为空格）。
 */
// 行尾重置的模式：单行注释、普通引号与未闭合正则在行尾结束；块注释、模板字符串与三引号可跨行
const LINE_TERMINATING_MASK_MODES = new Set(['line', 'single', 'double', 'regex'])
// 引号承载的模式（分发共用同一个遮蔽函数）
const QUOTED_MASK_MODES = new Set(['single', 'double', 'backtick'])

function maskSources(text, lang = '') {
  const lines = []
  let line = ''
  const st = new MaskState('code')
  const nestedBlock = NESTED_BLOCK_COMMENT_LANGS.has(lang)
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    const next = text[i + 1]
    if (ch === '\n') {
      lines.push(line)
      line = ''
      if (LINE_TERMINATING_MASK_MODES.has(st.mode)) {
        if (st.mode === 'regex') st.regexClass = false
        st.mode = 'code'
      }
      continue
    }
    if (st.mode === 'line') { line += ' '; continue }
    if (st.mode === 'block') {
      const r = maskBlockChar(ch, next, line, st, nestedBlock)
      line = r.line
      i += r.skip
      continue
    }
    if (st.mode === 'triple') {
      const r = maskTripleChar(ch, next, line, st, text, i)
      line = r.line
      i += r.skip
      continue
    }
    if (st.mode === 'regex') {
      const r = maskRegexChar(ch, next, line, st)
      line = r.line
      i += r.skip
      continue
    }
    if (QUOTED_MASK_MODES.has(st.mode)) {
      const r = maskQuotedChar(ch, next, line, st)
      line = r.line
      i += r.skip
      continue
    }
    const r = maskCodeChar(ch, next, line, st, lang, text, i)
    if (r) {
      line = r.line
      i += r.skip
      continue
    }
    line += ch
  }
  lines.push(line)
  return lines
}

/**
 * 从源码轻量提取类继承声明（不解析完整 AST）。
 * 只取高置信语法：`extends` 关键字（JS/TS/Java/PHP/Dart/Scala/GDScript）
 * 与 Python 的 `class B(A):`（含带点基类 `class B(pkg.A)` 与多基类
 * `class B(A, C)`：基类归一到最后一段，模块前缀记在 `module` 上，供导入
 * 来源证明判断"是否索引外类型"）。C#/Kotlin/Swift 的 `:` 语法按语言保守处理
 * （见下方各分支），接口/协议不误判为祖先。遮蔽后的行参与匹配，注释与
 * 字符串不会误提。
 * @param {string} text - 源码全文。
 * @param {string} [lang] - 语言 id（csharp/kotlin/swift 时启用冒号语法）。
 * @returns {Array<{name:string, base:string, module?:string}>} 去重后的
 *   （子类，父类）对；带点基类额外给出 `module` 前缀。
 */
const SWIFT_PROTOCOL_SUFFIXES = ['Protocol', 'Delegate', 'DataSource', 'Convertible', 'Representable']

/**
 * JS/TS 的 `class B extends A` 继承对提取。
 * @param {string} line - 遮蔽后的源码行。
 * @param {(name:string, base:string, module?:string) => void} add - 去重登记回调。
 * @returns {void}
 */
function collectExtendsInheritance(line, add) {
  const reExtends = /\bclass\s+([A-Za-z_$][\w$]*)\s+extends\s+([A-Za-z_$][\w$]*)/g
  let match = reExtends.exec(line)
  while (match !== null) {
    add(match[1], match[2])
    match = reExtends.exec(line)
  }
}

/**
 * Python 的 `class B(A):`、`class B(pkg.A):`、`class B(A, C)` 与
 * `class B(metaclass=M)` 基类提取；基类归一到最后一段，模块前缀保留在 module 上。
 * @param {string} line - 遮蔽后的源码行。
 * @param {(name:string, base:string, module?:string) => void} add - 去重登记回调。
 * @returns {void}
 */
function collectPythonInheritance(line, add) {
  const rePythonClass = /^\s*class\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*:/g
  let match = rePythonClass.exec(line)
  while (match !== null) {
    for (const raw of match[2].split(',')) {
      const token = raw.trim()
        .replace(/\[[^\]]*\]/g, '')
        .replace(/\s+/g, '')
      if (!token || token.includes('=') || token.startsWith('*') || token.startsWith('**')) continue
      const dotted = /^([A-Za-z_]\w*(?:\.(?:[A-Za-z_]\w*))*)$/.exec(token)
      if (!dotted) continue
      const parts = dotted[1].split('.')
      add(match[1], parts[parts.length - 1], parts.slice(0, -1).join('.'))
    }
    match = rePythonClass.exec(line)
  }
}

/**
 * C# 的 `class B : A, IFoo` 基类提取。只取第一个基础项，
 * 且按 `I`+大写 的接口约定排除。
 * @param {string} line - 遮蔽后的源码行。
 * @param {(name:string, base:string, module?:string) => void} add - 去重登记回调。
 * @returns {void}
 */
function collectCSharpInheritance(line, add) {
  const reCSharp = /^\s*(?:(?:public|internal|private|protected|static|sealed|abstract|partial|readonly|unsafe|file|new)\s+)*(?:class|record|struct)\s+([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)/g
  let match = reCSharp.exec(line)
  while (match !== null) {
    if (!/^I[A-Z]/.test(match[2])) add(match[1], match[2])
    match = reCSharp.exec(line)
  }
}

/**
 * Kotlin 的 `class B : A()` 基类提取（带构造括号才是基类，接口无括号）；
 * 带点基类归一到最后一段。
 * @param {string} line - 遮蔽后的源码行。
 * @param {(name:string, base:string, module?:string) => void} add - 去重登记回调。
 * @returns {void}
 */
function collectKotlinInheritance(line, add) {
  const reKotlin = /^\s*(?:(?:public|private|protected|internal|open|abstract|sealed|data|enum|annotation|value|inline|expect|actual|external)\s+)*class\s+([A-Za-z_]\w*)\s*:\s*([A-Za-z_][\w.]*)\s*\(/g
  let match = reKotlin.exec(line)
  while (match !== null) {
    add(match[1], match[2].slice(match[2].lastIndexOf('.') + 1))
    match = reKotlin.exec(line)
  }
}

/**
 * Swift 的 `class B: A, P` 基类提取。只取 class/actor 的第一个基础项，
 * 排除常见协议名后缀（Protocol/Delegate 等）。
 * @param {string} line - 遮蔽后的源码行。
 * @param {(name:string, base:string, module?:string) => void} add - 去重登记回调。
 * @returns {void}
 */
function collectSwiftInheritance(line, add) {
  const reSwift = /^\s*(?:(?:public|internal|private|fileprivate|open|final|abstract|required|convenience|override)\s+)*(?:class|actor)\s+([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)/g
  let match = reSwift.exec(line)
  while (match !== null) {
    if (!SWIFT_PROTOCOL_SUFFIXES.some(suffix => match[2].endsWith(suffix))) {
      add(match[1], match[2])
    }
    match = reSwift.exec(line)
  }
}

export function extractClassInheritance(text, lang = '') {
  if (typeof text !== 'string' || text.length === 0) return []
  const out = []
  const seen = new Set()
  /** @param {string} name @param {string} base @param {string} [module] */
  const add = (name, base, module = '') => {
    if (!name || !base || name === base) return
    const key = `${name}\u0000${base}\u0000${module}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(module ? { name, base, module } : { name, base })
  }
  for (const line of maskSources(text, lang)) {
    collectExtendsInheritance(line, add)
    collectPythonInheritance(line, add)
    if (lang === 'csharp') collectCSharpInheritance(line, add)
    else if (lang === 'kotlin') collectKotlinInheritance(line, add)
    else if (lang === 'swift') collectSwiftInheritance(line, add)
  }
  return out
}

/**
 * 从遮蔽后的源码行提取"变量名 → 类名"的高置信映射，用于把
 * `svc.method()` 这类限定符收窄到 `new Service()`/类型标注声明的类。
 * 只识别两种显式模式（赋值 new、类型标注），不猜测工厂返回或跨文件绑定。
 * @param {string[]} lines - 遮蔽后的源码行数组。
 * @returns {Map<string, string>} 变量名 → 类名。
 */
function extractReceiverTypes(lines) {
  /** @type {Map<string, string>} */
  const types = new Map()
  for (const line of lines) {
    // `svc = new Service()`（含 const/let/var/final 前缀，前缀由 \b 跳过）
    const reNew = /\b([A-Za-z_$][\w$]*)\s*=\s*new\s+([A-Za-z_$][\w$]*)/g
    let match = reNew.exec(line)
    while (match !== null) {
      if (!NON_CALL_KEYWORDS.has(match[1])) types.set(match[1], match[2])
      match = reNew.exec(line)
    }
    // `svc: Service = …` / `private svc: Service;`
    const reAnnotated = /\b([A-Za-z_$][\w$]*)\s*:\s*([A-Z][A-Za-z_$][\w$]*)\s*(?:=|;)/g
    match = reAnnotated.exec(line)
    while (match !== null) {
      if (!NON_CALL_KEYWORDS.has(match[1])) types.set(match[1], match[2])
      match = reAnnotated.exec(line)
    }
  }
  return types
}

/**
 * 拼接多行函数签名到闭括号行（`def name(\n    param: Type,\n)`）——
 * 与 joinParenImportNames 同构：起始行参数列表未闭合时拼接后续行。
 * @param {string} signature - 起始行的签名文本。
 * @param {string[]} lines - 源码行。
 * @param {number} headLine - 起始行索引（0-based）。
 * @returns {string} 拼接后的完整参数列表（剥括号）。
 */
function joinMultilineSignature(signature, lines, headLine) {
  // 起始行已有闭括号（单行签名含空参数 `def f():`）——不拼接
  if (lines[headLine].includes(')')) return signature
  const parts = [signature]
  let lastLine = headLine
  while (lastLine + 1 < lines.length) {
    lastLine += 1
    parts.push(lines[lastLine].trim())
    if (lines[lastLine].includes(')')) break
  }
  return parts.join(' ').replace(/[()]/g, ' ')
}

/**
 * 提取函数/方法签名的形参类型注解（v94，v95 起支持多行签名）：
 * `def f(agent: ExecutorAgent)` 的形参名 → 类型名，按作用域名分组——
 * receiver 调用（`agent.execute(...)`）据此推断 receiverType 收窄候选。
 * 跨函数同名形参类型不同时按作用域隔离（避免错误收窄）。
 * @param {string[]} lines - 遮蔽后的源码行。
 * @param {object[]} scopes - 作用域符号。
 * @param {string} lang - 语言 id。
 * @returns {Map<string, Map<string, string>>} 作用域名 → (形参名 → 类型名)。
 */
function collectScopeParamTypes(lines, scopes, lang) {
  const pattern = lang === 'python'
    ? /^\s*(?:async\s+)?def\s+[A-Za-z_]\w*\s*\(([^)]*)/
    : /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+[A-Za-z_$][\w$]*\s*\(([^)]*)/
  /** @type {Map<string, Map<string, string>>} */
  const byScope = new Map()
  for (const sym of Array.isArray(scopes) ? scopes : []) {
    if (!sym || !CALLABLE_KINDS.has(sym.kind) || !Number.isInteger(sym.line)) continue
    const signature = lines[sym.line - 1]
    if (typeof signature !== 'string') continue
    const match = pattern.exec(signature)
    if (!match) continue
    // 多行签名（v95）：起始行参数列表未闭合时拼接后续行到闭括号
    const paramsText = joinMultilineSignature(match[1], lines, sym.line - 1)
    const params = new Map()
    for (const raw of paramsText.split(',')) {
      const m = /([A-Za-z_$][\w$]*)\s*:\s*([A-Z][\w$]*)/.exec(raw)
      if (m) params.set(m[1], m[2])
    }
    if (params.size > 0) byScope.set(sym.name, params)
  }
  return byScope
}

/**
 * 提取函数/方法签名里的形参名，按作用域名分组，用于阻断"同名形参遮蔽
 * 外层赋值"的外部判定。支持多行签名（v95——与 collectScopeParamTypes
 * 同口径拼接）。方法简写（`name(args) {`）不识别。因此本表只用于**放弃**
 * 判定，不会扩大外部分流范围。同名作用域（如不同类里的同名方法）合并
 * 为一组，宁可多放弃。
 * @param {string[]} lines - 遮蔽后的源码行。
 * @param {object[]} scopes - 作用域符号（用于定位签名行）。
 * @param {string} lang - 语言 id。
 * @returns {Map<string, Set<string>>} 作用域名 → 形参名集合。
 */
function collectScopeParameters(lines, scopes, lang) {
  const pattern = lang === 'python'
    ? /^\s*(?:async\s+)?def\s+[A-Za-z_]\w*\s*\(([^)]*)/
    : /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+[A-Za-z_$][\w$]*\s*\(([^)]*)/
  /** @type {Map<string, Set<string>>} */
  const byScope = new Map()
  for (const sym of Array.isArray(scopes) ? scopes : []) {
    if (!sym || !CALLABLE_KINDS.has(sym.kind) || !Number.isInteger(sym.line)) continue
    const signature = lines[sym.line - 1]
    if (typeof signature !== 'string') continue
    const match = pattern.exec(signature)
    if (!match) continue
    // 多行签名（v95）：与 collectScopeParamTypes 同口径拼接
    const paramsText = joinMultilineSignature(match[1], lines, sym.line - 1)
    let names = byScope.get(sym.name)
    if (!names) {
      names = new Set()
      byScope.set(sym.name, names)
    }
    for (const raw of paramsText.split(',')) {
      const token = raw.trim().replace(/^\*+/, '').replace(/[:=].*$/, '').trim()
      if (/^[A-Za-z_$][\w$]*$/.test(token)) names.add(token)
    }
  }
  return byScope
}

/**
 * 按顶层分隔符切分表达式（忽略括号/方括号/花括号内的分隔符）。
 * @param {string} text - 表达式文本。
 * @param {string} separator - 单字符分隔符。
 * @returns {string[]} 切分结果。
 */
function splitTopLevel(text, separator) {
  const parts = []
  let depth = 0
  let current = ''
  for (const ch of text) {
    if (ch === '(' || ch === '[' || ch === '{') depth += 1
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1)
    if (ch === separator && depth === 0) {
      parts.push(current)
      current = ''
      continue
    }
    current += ch
  }
  parts.push(current)
  return parts
}

/**
 * JS/TS 对象解构绑定（`const { a, b: c } = expr`）：每个本地名按解构源
 * expr 记来源（`{ useState } = React` 的 React 成员调用不可能指向本仓
 * 库）。跳过 `...rest`、默认值 `a = 1`、嵌套解构 `a: { b }` 等复杂形态
 * （正则不匹配即丢弃）；命中时本地名由正则保证非空。
 * @param {string} line - 遮蔽后的单行源码。
 * @returns {Array<{name:string, rhs:string}>} 解构绑定（无解构时为空数组）。
 */
function jsObjectDestructuring(line) {
  const destr = /^\s*(?:export\s+)?(?:const|let|var)\s*\{(?<names>[^}]+)\}\s*(?::[^=]+)?=\s*(?<rhs>.+)$/.exec(line)
  if (!destr) return []
  const rhs = destr.groups.rhs.trim()
  const out = []
  for (const part of destr.groups.names.split(',')) {
    const partMatch = /^(?:[A-Za-z_$][\w$]*)(?:\s*:\s*([A-Za-z_$][\w$]*))?$/.exec(part.trim())
    if (partMatch) out.push({ name: partMatch[1] ?? part.trim(), rhs })
  }
  return out
}

/** 自引用根名（self/this/cls/super）：类属性绑定不登记为类属性定义。 */
const SELF_ROOTS = new Set(['self', 'this', 'cls', 'super'])

/**
 * Python 家族绑定：self/cls 属性赋值（可选类型注解）、普通赋值、
 * 海象赋值、for x in …、with … as x。
 * @param {string} line - 遮蔽后的单行源码。
 * @param {Array<object>} out - 绑定候选（就地追加）。
 * @returns {void}
 */
function pythonBindings(line, out) {
  // self.x = … / cls.x = …（可选类型注解 `self.x: T = …`）：receiver
  // 会在方法里以 x 出现，归属到所属类
  const attr = /^\s*(?:self|cls)\.([A-Za-z_]\w*)(?:\s*:\s*[^=]+?)?\s*=(?!=)\s*(.+)$/.exec(line)
  if (attr) out.push({ name: attr[1], rhs: attr[2].trim(), attr: true })
  const assign = /^\s*([A-Za-z_]\w*)(?:\s*:\s*[^=]+?)?\s*=(?!=)\s*(.+)$/.exec(line)
  if (assign) out.push({ name: assign[1], rhs: assign[2].trim() })
  // 海象赋值 `(m := re.search(...))`：绑定作用域与所在函数相同
  const walrus = /\(\s*([A-Za-z_]\w*)\s*:=\s*(.+?)\s*\)/.exec(line)
  if (walrus) out.push({ name: walrus[1], rhs: walrus[2].trim() })
  // for x in expr:（元组目标不取）
  const forIn = /^\s*(?:async\s+)?for\s+([A-Za-z_]\w*)\s+in\s+(.+?)\s*:\s*$/.exec(line)
  if (forIn) out.push({ name: forIn[1], rhs: forIn[2].trim() })
  // with expr as x[, expr as y]:（按顶层逗号拆分，支持括号内逗号）
  const withHead = /^\s*(?:async\s+)?with\s+(.+?)\s*:\s*$/.exec(line)
  if (withHead) {
    for (const part of splitTopLevel(withHead[1], ',')) {
      const pair = /^(.+?)\s+as\s+([A-Za-z_]\w*)$/.exec(part.trim())
      if (pair) out.push({ name: pair[2], rhs: pair[1].trim() })
    }
  }
}

/**
 * JS 家族绑定：this 属性赋值、const/let/var 声明、对象解构、
 * for…of/in，以及模块级类属性绑定（`X.attr = fn`——owner 记为被
 * 赋值的类名，供 self.attr(...) 的类层来源查询命中；staticmethod/
 * classmethod 包装解包取参数本体）。
 * @param {string} line - 遮蔽后的单行源码。
 * @param {Array<object>} out - 绑定候选（就地追加）。
 * @returns {void}
 */
function jsBindings(line, out) {
  const attr = /^\s*this\.([A-Za-z_$][\w$]*)\s*=(?!=)\s*(.+)$/.exec(line)
  if (attr) out.push({ name: attr[1], rhs: attr[2].trim(), attr: true })
  const decl = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(.+)$/.exec(line)
  if (decl) out.push({ name: decl[1], rhs: decl[2].trim() })
  // 对象解构 `const { a, b: c } = expr`：每个本地名按 expr 记来源
  // （`{ useState } = React` 的 React 成员调用不可能指向本仓库）
  out.push(...jsObjectDestructuring(line))
  const forOf = /^\s*for\s*\(\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s+(?:of|in)\s+(.+?)\s*\)\s*\{?\s*$/.exec(line)
  if (forOf) out.push({ name: forOf[1], rhs: forOf[2].trim() })
}

/**
 * 模块级类属性绑定（`ExecutorAgent._execute_docker = execute_docker`、
 * JS `Svc.handler = mod.fn`）：owner 记为被赋值的类名，供 self.attr(...)
 * 的类层来源查询命中（v84）；仅简单名接收者，self/this/cls/super 根
 * 由语言分支处理，函数内的 `obj.attr = …`（局部对象变更）不登记；
 * staticmethod/classmethod/property 包装解包取参数本体。
 * @param {string} line - 遮蔽后的单行源码。
 * @param {Array<object>} out - 绑定候选（就地追加）。
 * @returns {void}
 */
function classAttrBinding(line, out) {
  const classAttr = /^\s*([A-Za-z_]\w*)\.([A-Za-z_]\w*)\s*=(?!=)\s*(.+)$/.exec(line)
  if (!classAttr || SELF_ROOTS.has(classAttr[1])) return
  // `X.attr = staticmethod(fn)` / `classmethod(fn)`：包装调用的参数
  // 才是真实引用（fn 本体），包装器本身不是符号——解包取参数
  let rhs = classAttr[3].trim()
  const wrapper = /^(?:staticmethod|classmethod|property)\s*\(\s*(.+?)\s*\)$/.exec(rhs)
  if (wrapper) rhs = wrapper[1]
  out.push({ name: classAttr[2], rhs, attr: true, root: classAttr[1] })
}

/**
 * 解析一行里可能出现的绑定：赋值、`for x in …`、`with … as x`，以及
 * `self.x`/`this.x`/`X.x` 属性赋值。只取简单名目标与单一右侧表达式；
 * 元组解包、链式/增强赋值与属性链右侧不取，保证来源证据来自显式绑定。
 * @param {string} line - 遮蔽后的单行源码。
 * @param {string} lang - 语言 id。
 * @returns {Array<{name:string, rhs:string, attr?:boolean, root?:string}>} 绑定候选。
 */
function parseBindings(line, lang) {
  const out = []
  if (typeof line !== 'string' || line === '') return out
  if (lang === 'python') pythonBindings(line, out)
  else jsBindings(line, out)
  classAttrBinding(line, out)
  return out
}

/**
 * 判断右侧表达式是否含顶层条件分支（三元 `? :`、`a if c else b`、`or`/`and`
 * 短路）。这类表达式的取值取决于运行期条件，可能是不同来源的对象，不能当作
 * "单一调用链"的来源证据。
 * @param {string} value - 去除 await 后的右侧表达式。
 * @returns {boolean} 是否含顶层条件分支。
 */
function hasTopLevelConditional(value) {
  let depth = 0
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]
    if (ch === '(' || ch === '[' || ch === '{') depth += 1
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1)
    else if (depth === 0) {
      if (ch === '?') return true
      if (/\s/.test(ch) && /^\s+(?:if|else|or|and)\b/.test(value.slice(i))) return true
    }
  }
  return false
}

/**
 * 从右侧表达式提取"生产者链"：`re.compile(...)` → `re.compile`，
 * `new Service(...)` → `new Service`，`open(...)` → `open`。
 * 只接受调用式右侧；字面量、容器、变量别名、条件表达式等不产生来源证据。
 * @param {string} rhs - 右侧表达式。
 * @param {string} lang - 语言 id。
 * @returns {string} 生产者链；无法判定时为空串。
 */
function producerOf(rhs, lang) {
  const value = typeof rhs === 'string' ? rhs.replace(/^await\s+/, '').trim() : ''
  if (value === '') return ''
  if (hasTopLevelConditional(value)) return ''
  if (lang !== 'python') {
    const ctor = /^new\s+([A-Za-z_$][\w$]*)/.exec(value)
    if (ctor) return `new ${ctor[1]}`
  }
  const call = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/.exec(value)
  if (call) return call[1]
  // 纯成员引用（`React.createElement`，无调用括号）：按成员链记来源，
  // producerProof 可按链根（模块对象的本地绑定，如 React）证外部
  const member = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+)$/.exec(value)
  if (member) return member[1]
  // 纯标识符引用（解构源 `{ useState } = React` 的 React）：按名字记来源，
  // producerProof 同样按链根（=名字本身）查外部模块绑定
  const identifier = /^([A-Za-z_$][\w$]*)$/.exec(value)
  return identifier ? identifier[1] : ''
}

/**
 * 判定右侧表达式是否为**纯引用**（标识符或成员链，无调用括号、无 `new`、
 * 非字面量）——`orig = Class.method` 的 orig(...) 直接调用该方法，与
 * `orig = Class.method()`（调用结果，orig 调的是返回值）语义不同。
 * Python 的 self./cls. 根不算（实例属性引用），JS 的 this. 同理排除。
 * @param {string} rhs - 右侧表达式。
 * @param {string} lang - 语言 id。
 * @returns {boolean} 纯引用为 true。
 */
function isPureReferenceRhs(rhs, lang) {
  const value = typeof rhs === 'string' ? rhs.replace(/^await\s+/, '').trim() : ''
  if (!value || value.includes('(') || value.startsWith('new ')) return false
  if (lang === 'python') {
    if (/^(?:self|cls)\./.test(value)) return false
    return /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(value)
  }
  if (/^this\./.test(value)) return false
  return /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(value)
}

/**
 * 找到包含指定行的最内层作用域符号（函数/方法/类）。
 * @param {object[]} scopes - 作用域符号（kind ∈ SCOPE_KINDS）。
 * @param {number} line - 1-based 行号。
 * @returns {object|null} 最内层作用域；模块顶层为 null。
 */
function enclosingScope(scopes, line) {
  let best = null
  for (const sym of scopes) {
    if (sym.line <= line && line <= sym.endLine && (best === null || sym.line > best.line)) best = sym
  }
  return best
}

/**
 * 找到包含指定作用域的最近外层作用域（函数/方法/类）。
 * @param {object[]} scopes - 作用域符号。
 * @param {object} scope - 目标作用域。
 * @returns {object|null} 外层作用域；无则为 null。
 */
function enclosingParent(scopes, scope) {
  let best = null
  for (const sym of scopes) {
    if (sym === scope) continue
    if (sym.line <= scope.line && scope.endLine <= sym.endLine
      && (best === null || sym.line > best.line)) best = sym
  }
  return best
}

/**
 * wanted 范围过滤：类属性绑定（root 非空）是定义性记录，不受调用点
 * 范围限制——无调用点的文件同样登记；其余绑定按 wanted 集限定。
 * @param {{root?:string}} binding - 绑定候选。
 * @param {Set<string>|null} wanted - 调用点 receiver/调用名范围（null=全量）。
 * @returns {boolean} 允许登记为 true。
 */
function wantedAllows(binding, wanted) {
  return !wanted || binding.root || wanted.has(binding.name)
}

/**
 * 逐行收集绑定：按所属作用域（或类体属性归属）聚合生产者，并统计每个
 * 名字在整个文件里的绑定次数（模块/类体来源的唯一性判据）。
 * @param {string[]} lines - 遮蔽后的源码行数组。
 * @param {object[]} scopes - 函数/方法/类作用域符号。
 * @param {string} lang - 语言 id。
 * @param {Set<string>|null} wanted - 本文件出现的 receiver 名（限定提取范围）。
 * @returns {{byScope:Map<string, {name:string, owner:string, kind:string, line:number, producers:string[]}>,
 *   bindingCount:Map<string, number>}} 按作用域聚合的绑定与名字计数。
 */
function collectScopeBindings(lines, scopes, lang, wanted) {
  /** @type {Map<string, number>} 每个名字在整个文件里的绑定次数 */
  const bindingCount = new Map()
  /** @type {Map<string, {name:string, owner:string, kind:string, line:number, producers:string[]}>} */
  const byScope = new Map()
  for (let i = 0; i < lines.length; i += 1) {
    const scope = enclosingScope(scopes, i + 1)
    for (const binding of parseBindings(lines[i], lang)) {
      // 类属性绑定（root 非空）是定义性记录（`X.attr = fn` 的 fn 在
      // 整个文件可见），不受调用点范围限制——无调用点的文件同样登记
      if (!wantedAllows(binding, wanted)) continue
      let owner = scope ? scope.name : ''
      let kind = scope ? scope.kind : 'module'
      if (binding.attr) {
        if (binding.root) {
          // 模块级类属性绑定（`ExecutorAgent._x = fn`）：只在模块顶层
          // 登记（函数内的 obj.attr = … 是局部对象变更，不是类属性定义）；
          // owner 记为被赋值的类名，self.attr(...) 的类层来源查询命中
          if (kind !== 'module') continue
          owner = binding.root
          kind = 'class'
        } else {
          // self.x = … / cls.x = … / this.x = …：归属到所属类；不在方法内
          // （无 parent）时无法定位类
          if (!scope || scope.kind !== 'method' || typeof scope.parent !== 'string' || !scope.parent) continue
          owner = scope.parent
          kind = 'class'
        }
      }
      bindingCount.set(binding.name, (bindingCount.get(binding.name) ?? 0) + 1)
      const key = `${owner}\u0000${binding.name}`
      let record = byScope.get(key)
      if (!record) {
        record = { name: binding.name, owner, kind, line: i + 1, producers: [] }
        byScope.set(key, record)
      }
      record.producers.push(producerOf(binding.rhs, lang))
      // 记录右侧是否全部为纯引用（多绑定的合取）
      record.refRhs = (record.refRhs ?? true) && isPureReferenceRhs(binding.rhs, lang)
    }
  }
  return { byScope, bindingCount }
}

/**
 * 全部绑定都有可判定的调用式生产者（是否外部交由调用图证明阶段判定）。
 * @param {object} record - 绑定记录。
 * @returns {boolean} 生产者全部可判定。
 */
function resolvableRecord(record) {
  return record.producers.length > 0
    && record.producers.every(item => typeof item === 'string' && item !== '')
}

/**
 * 把一条来源记录写入结果数组（多次绑定时去重并附 producers）。
 * @param {Array<{name:string, producer:string, line:number, owner:string, producers?:string[]}>} origins - 结果数组。
 * @param {object} record - 绑定记录。
 * @param {string} owner - 归属作用域（闭包搬运时为内层函数名）。
 * @returns {void}
 */
function pushOriginEntry(origins, record, owner) {
  const producers = [...new Set(record.producers)]
  const entry = { name: record.name, producer: producers[0], line: record.line, owner }
  if (producers.length > 1) entry.producers = producers
  // 全部右侧均为纯引用（`orig = Class.method`）时标记：bare 调用 orig(...)
  // 可据此归因到被引用的方法/函数本体
  if (record.refRhs && producers.length > 0) entry.ref = true
  origins.push(entry)
}

/**
 * 发射作用域内来源：函数/方法按 (owner, name) 精确匹配（形参遮蔽跳过）；
 * 类体与模块顶层会被其他作用域复用，要求全文件唯一且不被任何形参遮蔽。
 * @param {object} opts - { byScope, scopeParams, anyParam, bindingCount, origins }。
 * @returns {void} 就地写入 origins。
 */
function emitScopeOrigins({ byScope, scopeParams, anyParam, bindingCount, origins }) {
  for (const record of byScope.values()) {
    if (!resolvableRecord(record)) continue
    const scoped = record.kind === 'function' || record.kind === 'method'
    if (scoped) {
      // 本作用域形参遮蔽同名绑定时不判
      const params = scopeParams.get(record.owner)
      if (params && params.has(record.name)) continue
    } else {
      // 类体与模块顶层会被其他作用域复用，要求全文件唯一且不被任何形参遮蔽
      if ((bindingCount.get(record.name) ?? 0) !== 1) continue
      if (anyParam.has(record.name)) continue
    }
    pushOriginEntry(origins, record, record.owner)
  }
}

/**
 * 自内层函数沿词法父链查找名字的外层可见绑定：外层形参同名则停止
 * 上溯；外层自己绑定了该名字时，可判定才采用，否则不继续往上猜。
 * @param {string} name - 待搬运的名字。
 * @param {object} scope - 内层作用域。
 * @param {object[]} scopes - 文件作用域列表（enclosingParent 查父链）。
 * @param {Map<string, object>} byScope - `作用域\0名字` → 绑定记录。
 * @param {Map<string, Set<string>>} scopeParams - 作用域名 → 形参集合。
 * @returns {object|null} 命中的外层绑定记录。
 */
function closureSourceForName(name, scope, scopes, byScope, scopeParams) {
  let source = null
  let parent = enclosingParent(scopes, scope)
  // 防环：对象字面量方法等形态的行号区间可能互相包含（writeText/readText
  // 互为"父"），无 visited 集合会上溯无限振荡（v91 修复）
  const visited = new Set([scope])
  while (parent !== null) {
    if (parent.kind !== 'function' && parent.kind !== 'method') break
    if (visited.has(parent)) break
    visited.add(parent)
    const parentParams = scopeParams.get(parent.name)
    // 外层形参同名 → 外层可见的不是那条绑定，停止上溯
    if (parentParams && parentParams.has(name)) break
    const record = byScope.get(`${parent.name}\u0000${name}`)
    if (record) {
      // 外层自己绑定了这个名字：可判定就采用，否则不继续往上猜
      if (resolvableRecord(record)) source = record
      break
    }
    parent = enclosingParent(scopes, parent)
  }
  return source
}

/**
 * 为唯一命名的内层函数搬运外层可见绑定：只搬运该作用域真正用作
 * receiver 的名字（调用方给了逐作用域表时）；内层自有形参或已有
 * 绑定的名字跳过。
 * @param {object} scope - 内层作用域。
 * @param {object} opts - { scopes, byScope, scopeParams, wanted,
 *   receiverNamesByScope, origins }。
 * @returns {void} 就地写入 origins。
 */
function emitClosureForScope(scope, { scopes, byScope, scopeParams, wanted, receiverNamesByScope, origins }) {
  const ownParams = scopeParams.get(scope.name)
  const prefix = `${scope.name}\u0000`
  // 只搬运该作用域真正用作 receiver 的名字（调用方给了逐作用域表时）
  const used = receiverNamesByScope instanceof Map ? receiverNamesByScope.get(scope.name) : null
  if (used && used.size === 0) return
  for (const name of used ?? wanted) {
    if (ownParams && ownParams.has(name)) continue
    // 本作用域已有该名字的绑定（无论是否可判定）→ 外层不可见
    if (byScope.has(`${prefix}${name}`)) continue
    const source = closureSourceForName(name, scope, scopes, byScope, scopeParams)
    if (source !== null) pushOriginEntry(origins, source, scope.name)
  }
}

/**
 * 重名作用域的闭包搬运：各实例对同一名字的闭包来源（生产者链）完全
 * 一致才搬运（归因目标由生产者链决定，与归属方法名/绑定行号无关）；
 * 任一实例自有形参/自有绑定、来源不同或不可解析则保守跳过。
 * @param {object[]} instances - 同名作用域实例列表。
 * @param {object} opts - { scopes, byScope, scopeParams, wanted, receiverNamesByScope, origins }。
 * @returns {void} 就地写入 origins。
 */
function emitClosureForSameName(instances, opts) {
  const { scopes, byScope, scopeParams, wanted, receiverNamesByScope, origins } = opts
  // 收集各实例用作 receiver/调用的名字并集
  const used = new Set()
  for (const scope of instances) {
    const names = receiverNamesByScope instanceof Map ? receiverNamesByScope.get(scope.name) : null
    for (const name of names ?? wanted ?? []) used.add(name)
  }
  for (const name of used) {
    // 任一实例自有形参或自有绑定即跳过（与单实例口径一致）
    const blocked = instances.some(scope => {
      const ownParams = scopeParams.get(scope.name)
      return (ownParams && ownParams.has(name)) || byScope.has(`${scope.name}\u0000${name}`)
    })
    if (blocked) continue
    // 各实例都必须解析出来源且生产者链完全一致
    const sources = instances.map(scope =>
      closureSourceForName(name, scope, scopes, byScope, scopeParams))
    const resolvable = sources.filter(source => source !== null)
    if (resolvable.length !== sources.length) continue
    const firstProducers = JSON.stringify(resolvable[0].producers)
    const same = resolvable.every(source =>
      JSON.stringify(source.producers) === firstProducers)
    if (!same) continue
    for (const scope of instances) {
      const source = closureSourceForName(name, scope, scopes, byScope, scopeParams)
      if (source) pushOriginEntry(origins, source, scope.name)
    }
  }
}

function emitClosureOrigins({ scopes, byScope, scopeParams, wanted, receiverNamesByScope, origins }) {
  // 按作用域名分组（同名实例共享结果表键）
  /** @type {Map<string, object[]>} */
  const groups = new Map()
  for (const scope of scopes) {
    if (scope.kind !== 'function' && scope.kind !== 'method') continue
    const list = groups.get(scope.name) ?? []
    list.push(scope)
    groups.set(scope.name, list)
  }
  const opts = { scopes, byScope, scopeParams, wanted, receiverNamesByScope, origins }
  for (const instances of groups.values()) {
    if (instances.length === 1) {
      emitClosureForScope(instances[0], opts)
    } else {
      emitClosureForSameName(instances, opts)
    }
  }
}

/**
 * 从源码提取 receiver 的来源绑定（结构性证据，供外部判定使用）。
 *
 * 覆盖三类高置信绑定：赋值（`x = re.compile(…)`）、迭代（`for m in
 * pattern.finditer(…)`）、上下文管理器（`with open(…) as f`）、海象赋值
 * （`(m := re.search(…))`），以及 `self.x`/`this.x` 属性赋值。函数/方法
 * 作用域按 (owner, name) 精确匹配，因此不同函数各自绑定互不污染；模块顶层
 * 与类体的来源会被更内层作用域复用，所以额外要求该名字在整个文件里只出现
 * 一次绑定。
 *
 * 同一作用域内多次绑定时**保留全部生产者**（`producers` 字段）：只要每一次
 * 绑定都能独立证明来自索引之外，运行期无论走到哪一支都不可能是仓库定义。
 * 任何一次绑定来源不明（非调用式右值、形参）则整条记录放弃。
 *
 * 闭包捕获：内层函数没有自己的绑定、也没有同名形参时，把外层函数里可见的
 * 绑定搬进内层作用域（`owner` 记为内层函数名），使
 * `start = threading.Event()` 之后内层线程函数里的 `start.wait()` 可判定。
 * 只搬运**本文件真正用作 receiver** 的名字，且要求内层作用域名在文件内唯一。
 * @param {string[]} lines - 遮蔽后的源码行数组。
 * @param {object[]} symbols - 文件符号。
 * @param {string} lang - 语言 id（仅 python/javascript/typescript 生效）。
 * @param {Set<string>} [receiverNames] - 本文件出现的 receiver 名（限定提取范围）。
 * @param {Map<string, Set<string>>} [receiverNamesByScope] - 各作用域实际用作
 *   receiver 的名字（限定闭包搬运范围，避免把无关绑定搬进内层）。
 * @returns {Array<{name:string, producer:string, line:number, owner:string,
 *   producers?:string[]}>} 按名字/行号排序的来源记录；owner 为空串表示模块
 *   顶层，类名表示类体属性。多次绑定且生产者不同时附带 `producers`。
 */
export function extractReceiverOrigins(lines, symbols, lang = '', receiverNames = null,
  receiverNamesByScope = null) {
  if (!ORIGIN_LANGS.has(lang) || !Array.isArray(lines)) return []
  const wanted = receiverNames instanceof Set ? receiverNames : null
  if (wanted && wanted.size === 0) return []
  const scopes = (Array.isArray(symbols) ? symbols : []).filter(sym =>
    sym && SCOPE_KINDS.has(sym.kind) && typeof sym.name === 'string'
    && Number.isInteger(sym.line) && Number.isInteger(sym.endLine))
  const scopeParams = collectScopeParameters(lines, scopes, lang)
  /** @type {Set<string>} 文件内任意函数的形参名（模块/类体来源的遮蔽判据） */
  const anyParam = new Set()
  for (const names of scopeParams.values()) for (const name of names) anyParam.add(name)
  const { byScope, bindingCount } = collectScopeBindings(lines, scopes, lang, wanted)
  /** @type {Array<{name:string, producer:string, line:number, owner:string, producers?:string[]}>} */
  const origins = []
  emitScopeOrigins({ byScope, scopeParams, anyParam, bindingCount, origins })
  if (wanted) emitClosureOrigins({ scopes, byScope, scopeParams, wanted, receiverNamesByScope, origins })
  origins.sort((a, b) => (a.name === b.name ? 0 : a.name < b.name ? -1 : 1) || a.line - b.line
    || (a.owner === b.owner ? 0 : a.owner < b.owner ? -1 : 1))
  return origins
}

/**
 * 筛选可调用符号（函数/方法，且行号区间完整）。
 * @param {object[]} symbols - 文件符号。
 * @returns {object[]} 可调用符号。
 */
function callableSymbols(symbols) {
  return (Array.isArray(symbols) ? symbols : []).filter(sym =>
    sym && CALLABLE_KINDS.has(sym.kind) && typeof sym.name === 'string'
    && Number.isInteger(sym.line) && Number.isInteger(sym.endLine))
}

/**
 * 定位行号所属的最近（起始行最大）可调用符号：嵌套闭包归属到内层。
 * @param {object[]} callables - 可调用符号。
 * @param {number} ownerLine - 当前行号（1-based）。
 * @returns {{owner:string|null, ownerParent:string}} 归属符号名与父类名。
 */
function ownerOfLine(callables, ownerLine) {
  let owner = null
  let ownerParent = ''
  let ownerStart = -1
  for (const sym of callables) {
    if (sym.line <= ownerLine && ownerLine <= sym.endLine && sym.line > ownerStart) {
      owner = sym.name
      ownerParent = typeof sym.parent === 'string' ? sym.parent : ''
      ownerStart = sym.line
    }
  }
  return { owner, ownerParent }
}

/**
 * 判定方法调用是否以**匿名 receiver**（遮蔽后无名字的字面量）调用：调用名
 * 前紧邻 1–2 个连续 `.`（成员访问；≥3 个是展开运算符 `...f(`，非成员访问），
 * 且点号前（跳过空白）不是标识符字符、也不是 `)`/`]`/`}`（求值结果）或
 * `?`（可选链 `x?.name(`——receiver 是点号前**有名的**表达式）。
 * 遮蔽器把字符串/数字/正则字面量整体替换为空白（引号也消去），故
 * `'x'.split(...)`、`"".padStart(...)`、`` `${a}`.trim() ``、`40..toFixed()`
 *、`/re/.test(...)` 在遮蔽行里都呈 `…<非标识符字符><空白>.name(` 形态；
 * `foo().bar()`、`arr[i].run()`、`x?.y.run()` 的 receiver 是求值结果、可能
 * 指向仓库对象，保持原 bare 口径（已知债务：函数返回值 receiver 需类型/
 * 数据流分析，不在此猜测）。
 * @param {string} line - 遮蔽后的源码行。
 * @param {number} nameStart - 调用名在行内的起始位置。
 * @returns {boolean} receiver 是匿名字面量为 true。
 */
function isAnonymousReceiver(line, nameStart) {
  let i = nameStart - 1
  while (i >= 0 && (line[i] === ' ' || line[i] === '\t')) i -= 1
  // 连续点号：1–2 个是成员访问（`'a'.x` / `40..x`），≥3 个是展开（`...f(`）
  let dots = 0
  while (i >= 0 && line[i] === '.') { dots += 1; i -= 1 }
  if (dots === 0 || dots >= 3) return false
  while (i >= 0 && (line[i] === ' ' || line[i] === '\t')) i -= 1
  if (i < 0) return false
  const ch = line[i]
  return !/[A-Za-z0-9_$)\]}?]/.test(ch)
}

/**
 * 提取单行的全部调用点：捕获可选限定符（`name(`、`recv.name(`、
 * `a.b.c.name(`），receiver 保持末段（兼容既有语义），多段（≥2）时
 * 额外记完整链 receiverChain 供归因层降级到链根查来源；匿名 receiver
 * （字面量调用 `'x'.split(`）额外记 receiverAnonymous；
 * 关键字与定义行上的签名不计。达到单文件调用点上限即停。
 * @param {string} line - 遮蔽后的源码行。
 * @param {number} ownerLine - 当前行号（1-based）。
 * @param {string|null} owner - 归属符号名。
 * @param {string} ownerParent - 归属父类名。
 * @param {Set<string>} definedHere - 本行定义的符号名（签名，不是调用）。
 * @param {Set<string>} keywords - 非调用的关键字集合。
 * @param {Map<string, string>} receiverTypes - receiver → 推断类型。
 * @param {object[]} sites - 调用点收集表（就地追加）。
 * @returns {void}
 */
function matchSitesForLine(line, ownerLine, owner, ownerParent, definedHere, keywords, receiverTypes, sites) {
  const pattern = /\b((?:[A-Za-z_$][\w$]*\s*\.\s*)+)?([A-Za-z_$][\w$]*)\s*\(/g
  let match = pattern.exec(line)
  while (match !== null) {
    const qual = match[1] ?? ''
    const name = match[2]
    const segs = qual.length > 0 ? qual.split('.').map(seg => seg.trim()).filter(Boolean) : []
    const receiver = segs.length > 0 ? segs[segs.length - 1] : ''
    const receiverChain = segs.length > 1 ? segs.join('.') : undefined
    const receiverAnonymous = receiver === '' && isAnonymousReceiver(line, match.index + qual.length)
    if (!keywords.has(name) && !definedHere.has(name)) {
      sites.push({
        name, line: ownerLine, owner, ownerParent, receiver,
        ...(receiverAnonymous ? { receiverAnonymous: true } : {}),
        ...(receiverChain ? { receiverChain } : {}),
        ...(receiver && receiverTypes.has(receiver) ? { receiverType: receiverTypes.get(receiver) } : {}),
      })
      if (sites.length >= MAX_CALL_SITES_PER_FILE) return
    }
    match = pattern.exec(line)
  }
}

/**
 * 遮蔽后的源码逐行提取调用点（总数不超过单文件上限）。
 * @param {string[]} masked - 遮蔽后的源码行。
 * @param {Set<string>} keywords - 非调用的关键字集合。
 * @param {object[]} callables - 可调用符号。
 * @param {Map<string, string>} receiverTypes - receiver → 推断类型。
 * @returns {Array<{name:string, line:number, owner:string|null,
 *   ownerParent:string, receiver:string, receiverType?:string}>} 调用点。
 */
function collectCallSites(masked, keywords, callables, receiverTypes) {
  const sites = []
  for (let i = 0; i < masked.length && sites.length < MAX_CALL_SITES_PER_FILE; i += 1) {
    const ownerLine = i + 1
    // 最近（起始行最大）的包含函数：嵌套闭包归属到内层
    const { owner, ownerParent } = ownerOfLine(callables, ownerLine)
    // 定义行上的 `name(` 是签名，不是调用
    const definedHere = new Set(callables.filter(sym => sym.line === ownerLine).map(sym => sym.name))
    matchSitesForLine(masked[i], ownerLine, owner, ownerParent, definedHere, keywords, receiverTypes, sites)
  }
  return sites
}

/**
 * 汇总站点里真正用作 receiver 的名字（全局集合 + 按作用域分组），
 * 供来源提取限定范围，避免把无关局部分配写进索引。
 * @param {Array<{receiver:string, owner:string|null}>} sites - 调用点。
 * @returns {{receivers:Set<string>, receiversByOwner:Map<string, Set<string>>}}
 *   全局 receiver 名与 作用域名 → 该作用域用作 receiver 的名字。
 */
function receiversFromSites(sites) {
  const receivers = new Set()
  /** @type {Map<string, Set<string>>} 作用域名 → 该作用域里用作 receiver
   *  或 bare 调用名的名字（bare 调用经闭包捕获外层绑定的来源证明需要） */
  const receiversByOwner = new Map()
  for (const site of sites) {
    const name = site.receiver || (typeof site.name === 'string' && site.name ? site.name : '')
    if (!name) continue
    if (site.receiver) receivers.add(site.receiver)
    const owner = typeof site.owner === 'string' ? site.owner : ''
    if (!owner) continue
    let names = receiversByOwner.get(owner)
    if (!names) {
      names = new Set()
      receiversByOwner.set(owner, names)
    }
    names.add(name)
  }
  return { receivers, receiversByOwner }
}

/**
 * 动态导入字面量绑定（v93）：`tr = importlib.import_module("src.x.y")` /
 * `__import__("src.x.y")`——字符串字面量参数在遮蔽后丢失，须从原始文本
 * 提取；来源记录 producer 记模块点链，供 receiver 调用按模块绑定归因。
 * @param {string} text - 原始源码全文。
 * @param {string} lang - 语言 id（仅 python）。
 * @param {object[]} symbols - 文件符号（作用域归属用）。
 * @param {Set<string>|null} wanted - 本文件用作 receiver/调用的名字。
 * @returns {Array<{name:string, producer:string, line:number, owner:string}>}
 *   动态模块绑定来源记录。
 */
function extractDynamicModuleBindings(text, lang, symbols, wanted) {
  if (lang !== 'python' || typeof text !== 'string') return []
  const scopes = (Array.isArray(symbols) ? symbols : []).filter(sym =>
    sym && SCOPE_KINDS.has(sym.kind) && typeof sym.name === 'string'
    && Number.isInteger(sym.line) && Number.isInteger(sym.endLine))
  /** @type {Array<{name:string, producer:string, line:number, owner:string}>} */
  const out = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^\s*([A-Za-z_]\w*)\s*=\s*(?:importlib\.)?(?:import_module|__import__)\(\s*['"]([^'"]+)['"]/.exec(lines[i])
    if (!m) continue
    if (wanted && !wanted.has(m[1])) continue
    const scope = enclosingScope(scopes, i + 1)
    out.push({ name: m[1], producer: m[2], line: i + 1, owner: scope ? scope.name : '' })
  }
  return out
}

/**
 * 从源码文本提取调用点与 receiver 赋值来源（单次遮蔽，供索引一次落盘）。
 * 动态导入字面量绑定从原始文本并入（v93——字面量在遮蔽后丢失）。
 * @param {string} text - 源码全文。
 * @param {object[]} symbols - 该文件已提取的符号（含 line/endLine/kind/parent）。
 * @param {string} [lang] - 语言 id；python 时额外排除关键字伪调用点。
 * @returns {{sites: Array, receiverOrigins: Array}}
 *   有界调用点与接收者赋值来源。
 */
export function extractCalls(text, symbols, lang = '') {
  if (typeof text !== 'string' || text.length === 0) return { sites: [], receiverOrigins: [] }
  const keywords = lang === 'python'
    ? new Set([...NON_CALL_KEYWORDS, ...PYTHON_NON_CALL_KEYWORDS])
    : NON_CALL_KEYWORDS
  // Shell 的 heredoc 内容常是内嵌 Python/JSON/配置，不是 Shell 调用；
  // 复用符号提取器的 heredoc/引号/注释扫描，避免把整段内嵌代码当成调用点。
  const masked = lang === 'shell'
    ? shellScan(text.split('\n')).map(line => line.masked)
    : maskSources(text, lang)
  const receiverTypes = extractReceiverTypes(masked)
  const sites = collectCallSites(masked, keywords, callableSymbols(symbols), receiverTypes)
  const { receivers, receiversByOwner } = receiversFromSites(sites)
  // bare 调用名也进入来源收集的 wanted：模块级/外层作用域别名与解构
  // （`h = React.createElement`、`{ useState } = React`）的 bare 调用需要
  // 来源证明；receiverNamesByScope 保持 receiver-only，闭包捕获口径由
  // emitClosureForScope 的 used/wanted 自行处理
  const receiversWithCallees = new Set(receivers)
  for (const site of sites) {
    if (site.receiver === '' && site.name) receiversWithCallees.add(site.name)
    // self/this/cls 单段 receiver 的属性名（`self.handler = mod.fn` 后的
    // self.handler(...)）：属性绑定的来源提取需要该名进入范围
    if (site.receiver === 'self' || site.receiver === 'this' || site.receiver === 'cls') {
      receiversWithCallees.add(site.name)
    }
  }
  const receiverOrigins = extractReceiverOrigins(masked, symbols, lang, receiversWithCallees, receiversByOwner)
  // 动态导入字面量（v93）：字面量在遮蔽后丢失，从原始文本提取后并入
  receiverOrigins.push(...extractDynamicModuleBindings(text, lang, symbols, receiversWithCallees))
  // 形参类型注解（v94）：`def f(agent: ExecutorAgent)` 的 receiver 收窄
  const paramTypes = collectScopeParamTypes(masked,
    (Array.isArray(symbols) ? symbols : []).filter(sym =>
      sym && SCOPE_KINDS.has(sym.kind) && typeof sym.name === 'string'
      && Number.isInteger(sym.line) && Number.isInteger(sym.endLine)), lang)
  // 单文件截断披露：达到上限时停止收集（collectCallSites 的循环条件与
  // matchSitesForLine 的上限判断都以此为界），索引据此标记该文件
  return { sites, receiverOrigins, paramTypes, ...(sites.length >= MAX_CALL_SITES_PER_FILE ? { callSitesTruncated: true } : {}) }
}

/**
 * 从源码文本提取调用点，并归属到包含它的最近（最内层）函数/方法符号。
 * 同时记录限定符（receiver）、调用方所属类的 parent，以及变量名推断出的
 * 类型，供归因阶段收窄同名方法候选。
 * @param {string} text - 源码全文。
 * @param {object[]} symbols - 该文件已提取的符号（含 line/endLine/kind/parent）。
 * @param {string} [lang] - 语言 id；python 时额外排除关键字伪调用点。
 * @returns {Array<{name:string, line:number, owner:string|null,
 *   ownerParent:string, receiver:string, receiverType?:string}>} 有界调用点。
 */
export function extractCallSites(text, symbols, lang = '') {
  return extractCalls(text, symbols, lang).sites
}

/** 继承链上溯的祖先集合（v99）：receiverType 及其全部基类（深度上限防环）。
 * @param {string} receiverType - 推断的 receiver 类型类名。
 * @param {Map<string, string>} inheritance - 本地继承图。
 * @returns {Set<string>} 祖先集合（含自身）。
 */
function inheritanceAncestors(receiverType, inheritance) {
  const chain = new Set([receiverType])
  let current = inheritance.get(receiverType) ?? ''
  let hops = 0
  while (current && hops < MAX_INHERIT_DEPTH) {
    chain.add(current)
    current = inheritance.get(current) ?? ''
    hops += 1
  }
  return chain
}

/**
 * receiver 形态收窄（v99）：类名限定或推断类型——直接命中后沿继承链
 * 上溯（基类方法对子类实例有效）。
 * @param {object[]} candidates - 同名定义候选。
 * @param {string} receiver - receiver 名。
 * @param {string} receiverType - 推断的类型类名（可空）。
 * @param {Map<string, string>} inheritance - 本地继承图。
 * @returns {object[]} 收窄后的候选（原样返回=无收窄证据）。
 */
function narrowByReceiverClass(candidates, receiver, receiverType, inheritance) {
  // 类名限定，或变量经 `new Foo()`/类型标注推断出的类：两者都先尝试
  const narrowed = candidates.filter(candidate => candidate.parent === receiver
    || (receiverType !== '' && candidate.parent === receiverType))
  if (narrowed.length > 0) return narrowed
  // 继承链上溯——receiverType 的基类方法对子类实例有效
  // （`agent._extract_python_code()`：agent: GeneratorAgent，方法声明在
  // 基类 BaseAgent）
  if (receiverType !== '') {
    const chain = inheritanceAncestors(receiverType, inheritance)
    const inherited = candidates.filter(candidate => chain.has(candidate.parent))
    if (inherited.length > 0) return inherited
  }
  return candidates
}

/**
 * 用调用点的限定符与 owner 的 parent 收窄同名方法候选。
 * 只在候选多于一个时调用；收窄无果时原样返回，由歧义规则决定是否建边。
 * @param {Array<{path:string, line:number, parent?:string}>} candidates - 同名定义。
 * @param {{receiver?:string, ownerParent?:string, receiverType?:string}} site - 调用点。
 * @param {Map<string, string>} inheritance - 类名 → 父类名（唯一定义才入表）。
 * @returns {Array<{path:string, line:number, parent?:string}>} 收窄后的候选。
 */
function narrowByParent(candidates, site, inheritance) {
  const receiver = typeof site.receiver === 'string' ? site.receiver : ''
  const ownerParent = typeof site.ownerParent === 'string' ? site.ownerParent : ''
  const receiverType = typeof site.receiverType === 'string' ? site.receiverType : ''
  // Python/Ruby 用 self，JS/Java/C#/Kotlin/Swift 用 this/super
  if (receiver === 'this' || receiver === 'super' || receiver === 'self') {
    if (!ownerParent) return candidates
    // 最近优先的继承链；super 跳过自身类，从父类开始找
    const chain = []
    const seen = new Set()
    let current = ownerParent
    while (current && !seen.has(current) && chain.length < MAX_INHERIT_DEPTH) {
      seen.add(current)
      chain.push(current)
      current = inheritance.get(current) ?? ''
    }
    const levels = receiver === 'super' ? chain.slice(1) : chain
    for (const cls of levels) {
      const atLevel = candidates.filter(candidate => candidate.parent === cls)
      if (atLevel.length > 0) return atLevel
    }
    return candidates
  }
  if (receiver) return narrowByReceiverClass(candidates, receiver, receiverType, inheritance)
  return candidates
}

/**
 * 框架属性生成器（pytest.mark 等）的外部证据：仓库内无同名符号才判。
 * @param {string} name - receiver 或链根名。
 * @param {Set<string>} [knownNames] - 仓库所有符号名。
 * @returns {boolean} 属于框架属性生成器且仓库内无同名符号。
 */
function frameworkPropertyReceiver(name, knownNames) {
  return !!name && FRAMEWORK_PROPERTY_RECEIVERS.has(name) && !(knownNames && knownNames.has(name))
}

/**
 * Python 语言的外部调用证明（receiver/内置/标准库/方法族）。
 * 仅判定可确定的外部情形；不命中返回 false 由调用方继续后续通用检查。
 * @param {string} name - 调用名。
 * @param {string} receiver - receiver（空串表示 bare 调用）。
 * @param {Set<string>} [knownNames] - 仓库所有符号名。
 * @returns {boolean} 命中 Python 白名单的外部证据。
 */
function pythonExternalProof(name, receiver, knownNames) {
  if (receiver && PYTHON_MODULE_RECEIVERS.has(receiver)) return true
  if (frameworkPropertyReceiver(receiver, knownNames)) return true
  if (!receiver && (PYTHON_BUILTINS.has(name) || PYTHON_STDLIB_TYPES.has(name))) return true
  // 内置方法既可能带 receiver（lines.append）也可能 bare（导入的 patch）
  if (PYTHON_BUILTIN_METHODS.has(name)) return true
  // pydantic 模型族：receiver 是仓库内类、方法继承自外部 BaseModel
  if (receiver && PYDANTIC_MODEL_METHODS.has(name)
      && knownNames && knownNames.has(receiver)) return true
  return false
}

/**
 * 多段限定链的外部证明：外部证据在链根（path/mock/sys）上。
 * Python 与通用 receiver 表分别判定；self/this/super 链根由调用方排除。
 * @param {string} chainRoot - 链根名。
 * @param {string} lang - 语言 id。
 * @param {Set<string>} [knownNames] - 仓库所有符号名。
 * @returns {boolean} 链根属于已知外部模块对象。
 */
function isExternalChainRoot(chainRoot, lang, knownNames) {
  if (lang === 'python') {
    if (PYTHON_MODULE_RECEIVERS.has(chainRoot)) return true
    if (frameworkPropertyReceiver(chainRoot, knownNames)) return true
    return false
  }
  return EXTERNAL_RECEIVERS.has(chainRoot)
}

/**
 * self/this/super 链根（以及空链根）：绝不判外部的内部引用。
 * @param {string} [chainRoot] - 链根名。
 * @returns {boolean} 属于内部引用链根。
 */
function isSelfChainRoot(chainRoot) {
  return !chainRoot || chainRoot === 'self' || chainRoot === 'this' || chainRoot === 'super'
}

/**
 * 判断一个没有本仓库定义的调用点是否属于已知外部 API。
 * 保守：只有命中明确的模块对象、框架属性生成器（pytest `mark`，仓库内
 * 无同名符号时）、全局函数或在无定义时命中内置原型方法名才算外部；
 * pydantic 模型族（receiver 是仓库内类、方法名属于 BaseModel）也计外部；
 * Python 另按语言匹配内置函数与标准库/fixture receiver，其余仍
 * 计入 unresolved（真正的召回缺口，不假装覆盖）。
 * @param {{name:string, receiver?:string}} site - 调用点。
 * @param {string} [lang] - 语言 id；python 时启用 Python 白名单。
 * @param {Set<string>} [knownNames] - 仓库所有符号名（含 class/type 等非 callable），
 *   命中即不判外部，避免本地类与内置名同名时误标。
 * @returns {boolean} 是否为已知外部调用。
 */
export function isExternalCall(site, lang = '', knownNames) {
  const receiver = typeof site.receiver === 'string' ? site.receiver : ''
  if (knownNames && knownNames.has(site.name)) return false
  if (lang === 'python' && pythonExternalProof(site.name, receiver, knownNames)) return true
  if (receiver && EXTERNAL_RECEIVERS.has(receiver)) return true
  if (!receiver && EXTERNAL_GLOBALS.has(site.name)) return true
  if (EXTERNAL_METHODS.has(site.name)) return true
  // 多段限定链降级：`path.posix.dirname()`、`mock.patch.object()`、
  // `sys.stdout.reconfigure()` 的外部证据在链根（path/mock/sys）上；
  // self/this/super 链根绝不判外部（self._condition.wait 是仓库内引用）
  const chainRoot = receiverChainRoot(site)
  if (!isSelfChainRoot(chainRoot) && isExternalChainRoot(chainRoot, lang, knownNames)) return true
  return false
}

/** 来源链回溯的最大深度（防止 `a = b(); b = a()` 这类循环绑定）。 */
const MAX_ORIGIN_DEPTH = 3

/**
 * 在文件内按作用域查找来源绑定：本作用域 → 所属类 → 模块顶层。
 * @param {Map<string, {name:string, producer:string}>|undefined} origins - 该文件的来源表。
 * @param {string} name - 变量名。
 * @param {string} owner - 查询作用域（函数/方法名或类名，空串为模块顶层）。
 * @param {string} [parent] - 作用域所属类名。
 * @returns {{name:string, producer:string}|null} 命中的来源。
 */
function lookupOrigin(origins, name, owner, parent = '') {
  if (!origins || typeof name !== 'string' || !name) return null
  const exact = origins.get(`${owner}\u0000${name}`)
  if (exact) return exact
  if (parent) {
    const inherited = origins.get(`${parent}\u0000${name}`)
    if (inherited) return inherited
  }
  return origins.get(`\u0000${name}`) ?? null
}

/**
 * 解析生产者链：去空格、剥离 `new ` 构造前缀、取链根名字。
 * @param {string} producer - 生产者链（`re.compile` / `new Foo` / `open`）。
 * @returns {{ctor:boolean, chain:string, root:string}|null} 解析结果；
 *   空值或无链根时返回 null。
 */
function parseProducerChain(producer) {
  const value = typeof producer === 'string' ? producer.trim() : ''
  if (!value) return null
  const ctor = value.startsWith('new ')
  const chain = ctor ? value.slice(4).trim() : value
  if (!chain) return null
  const root = chain.split('.')[0]
  if (!root) return null
  return { ctor, chain, root }
}

/**
 * 判定链根是否可能是本仓库对象（仓库里有同名符号或同名类时，
 * 生产者可能是本仓库对象，不判外部）。
 * @param {string} root - 链根名字。
 * @param {{knownNames?:Set<string>, classNames?:Set<string>}} ctx - 判定上下文。
 * @returns {boolean} 仓库内存在同名定义为 true。
 */
function isRepoLocalRoot(root, ctx) {
  if (ctx.knownNames && ctx.knownNames.has(root)) return true
  if (ctx.classNames && ctx.classNames.has(root)) return true
  return false
}

/**
 * 判定 Python 语言的链根是否可证明来自索引之外：已知模块对象/全局
 * 构造器（`re`、`logging`…）、内置函数与标准库类型（单段链）、
 * 外部导入绑定的名字（`SourceFileLoader`）。
 * @param {string} root - 链根名字。
 * @param {string} chain - 完整生产者链。
 * @param {{names?:Set<string>, modules?:Set<string>, boundModules?:Set<string>}} [info]
 *   该文件的外部导入绑定。
 * @returns {boolean} 可证明外部为 true。
 */
function pythonRootIsExternal(root, chain, info) {
  if (PYTHON_MODULE_RECEIVERS.has(root)) return true
  if (chain === root && (PYTHON_BUILTINS.has(root) || PYTHON_STDLIB_TYPES.has(root))) return true
  if (info?.names?.has(root) || info?.modules?.has(root) || info?.boundModules?.has(root)) return true
  return false
}

/**
 * 传递性来源：root 是本文件里另一个已判定来源的绑定
 * （如 `pattern = re.compile(…)` 后的 `pattern.finditer(…)`），
 * 按 owner 作用域回溯（深度上限 MAX_ORIGIN_DEPTH）。
 * @param {string} root - 链根名字。
 * @param {{origins?:Map<string, {name:string, producer:string}>|null, owner?:string}} ctx
 *   判定上下文。
 * @param {number} depth - 当前回溯深度。
 * @returns {boolean} 可证明外部为 true。
 */
function transitiveRootExternal(root, ctx, depth) {
  if (depth < MAX_ORIGIN_DEPTH && ctx.origins) {
    const nested = lookupOrigin(ctx.origins, root, typeof ctx.owner === 'string' ? ctx.owner : '')
    if (nested) {
      return producerProof(nested.producer, { ...ctx, owner: nested.owner }, depth + 1)
    }
  }
  return false
}

/**
 * 证明一条 receiver 生产者链来自索引之外。只有Known 模块对象/全局
 * 构造器、内置函数与标准库类型、外部导入绑定的名字才成立。
 * 动态生产者（`require`、`importlib`、`functools`、`copy` 等）返回的
 * 对象类型取决于运行期参数，可能包装仓库内代码，一律不判外部。
 * @param {string} producer - 生产者链（`re.compile` / `new Foo` / `open`）。
 * @param {{lang?:string, knownNames?:Set<string>, classNames?:Set<string>,
 *   info?:object, origins?:Map<string, {name:string, producer:string}>|null,
 *   owner?:string}} ctx - 判定上下文（origins/owner 用于来源回溯）。
 * @param {number} depth - 当前回溯深度。
 * @returns {boolean} 是否可证明来自索引之外。
 */
function producerProof(producer, ctx, depth) {
  const parsed = parseProducerChain(producer)
  if (!parsed) return false
  const { ctor, chain, root } = parsed
  if (DYNAMIC_PRODUCER_ROOTS.has(root)) return false
  // 仓库里存在同名符号/类时，生产者可能是本仓库对象，不判外部
  if (isRepoLocalRoot(root, ctx)) return false
  // 链根是外部导入绑定的模块对象（`React.createElement` 的 React、
  // 解构源 `{ useState } = React` 的 React）→ 成员调用/成员引用不可能
  // 指向本仓库
  if (ctx.info?.boundModules?.has(root)) return true
  if (ctor) return true
  if (ctx.lang === 'python') {
    if (pythonRootIsExternal(root, chain, ctx.info)) return true
  } else if (EXTERNAL_RECEIVERS.has(root) || EXTERNAL_GLOBALS.has(root)) {
    return true
  }
  return transitiveRootExternal(root, ctx, depth)
}

/**
 * 判断一条 receiver 生产者链是否来自索引之外。
 * @param {string} producer - 生产者链（`re.compile` / `new Foo` / `open`）。
 * @param {string} lang - 语言 id。
 * @param {Set<string>} knownNames - 仓库所有符号名（含 class/type 等非 callable）。
 * @param {Set<string>} classNames - 仓库所有类名。
 * @param {{names?:Set<string>, modules?:Set<string>, boundModules?:Set<string>}} [info]
 *   该文件的外部导入绑定。
 * @returns {boolean} 是否可证明来自索引之外。
 */
export function producerIsExternal(producer, lang = '', knownNames, classNames, info) {
  return producerProof(producer, { lang, knownNames, classNames, info, origins: null, owner: '' }, 0)
}

/**
 * 判断一条 receiver 来源是否整体来自索引之外。同一作用域内可能有多条绑定
 * （`match = _A.finditer(...)` 与 `match = _B.finditer(...)` 分别在不同分支），
 * 只有每一条都能独立证明才成立：运行期走任一支都不可能是仓库定义。
 * @param {{producer:string, producers?:string[]}} origin - 来源记录。
 * @param {object} ctx - 判定上下文（同 {@link producerProof}）。
 * @returns {boolean} 是否可证明来自索引之外。
 */
function originIsExternal(origin, ctx) {
  const producers = Array.isArray(origin.producers) && origin.producers.length > 0
    ? origin.producers
    : [origin.producer]
  return producers.every(producer => producerProof(producer, ctx, 0))
}

/**
 * 按调用点的作用域查找 receiver 的来源绑定：本函数/方法 → 所属类 → 模块顶层。
 * @param {Map<string, {name:string, producer:string}>|undefined} origins - 该文件的来源表。
 * @param {{receiver?:string, owner?:string|null, ownerParent?:string}} site - 调用点。
 * @returns {{name:string, producer:string}|null} 命中的来源。
 */
function receiverOriginFor(origins, site) {
  const receiver = typeof site.receiver === 'string' ? site.receiver : ''
  if (!receiver) return null
  const owner = typeof site.owner === 'string' ? site.owner : ''
  const parent = typeof site.ownerParent === 'string' ? site.ownerParent : ''
  const exact = lookupOrigin(origins, receiver, owner, parent)
  if (exact) return exact
  // 链根降级：`path.posix.dirname()` 的绑定证据在链根 path 上（末级 posix
  // 从不单独绑定），找不到末级来源时按链根查
  const chainRoot = receiverChainRoot(site)
  return chainRoot ? lookupOrigin(origins, chainRoot, owner, parent) : null
}

/**
 * 取多段限定链的根段（`path.posix` → `path`、`mock.patch` → `mock`）。
 * 仅用于无末级证据时的降级查询；self/this/super 根由调用侧排除（绝不
 * 把 self.x.y() 当外部调用）。
 * @param {{receiverChain?:string}} site - 调用点。
 * @returns {string} 根段名；无链返回空串。
 */
function receiverChainRoot(site) {
  const chain = typeof site.receiverChain === 'string' ? site.receiverChain : ''
  if (!chain) return ''
  return chain.split('.')[0] ?? ''
}

/**
 * 构造再导出来源解析器（带缓存）：无文件清单时一律返回空。
 * @param {Array<object>} edges - 索引的文件级依赖边。
 * @param {Array<object>} [files] - 索引文件，提供再导出链解析所需的符号表。
 * @returns {(barrel:string, name:string)=>Array<{path:string, name:string}>}
 *   `barrel 导出名` → 真实定义来源列表。
 */
function makeOriginResolver(edges, files = []) {
  const list = Array.isArray(files) ? files : []
  const maps = list.length > 0 ? buildReexportMaps(edges, list) : null
  const definitions = list.length > 0 ? exportedNamesByFile(list) : null
  /** @type {Map<string, Array<{path:string, name:string}>>} */
  const originCache = new Map()
  /** @param {string} barrel @param {string} name */
  return (barrel, name) => {
    if (!maps || !definitions) return []
    const key = `${barrel}\u0000${name}`
    if (originCache.has(key)) return originCache.get(key)
    const origins = resolveReexportOrigins(barrel, name, maps, definitions)
    originCache.set(key, origins)
    return origins
  }
}

/**
 * 登记一条本地导入绑定：本地名无效（空、`*`、`default:` 前缀）时跳过；
 * 唯一再导出来源时采用真实定义（barrel 仅是通道），多来源或解析失败时
 * 保留边目标与原名，不扩大候选。
 * @param {Map<string, Map<string, {paths:Set<string>, names:Set<string>}>>} bindings
 *   导入绑定总表。
 * @param {{from:string, to:string}} edge - 导入边。
 * @param {string} local - 本地绑定名。
 * @param {string} original - 目标模块的原始导出名。
 * @param {(barrel:string, name:string)=>Array<{path:string, name:string}>} originsFor
 *   再导出来源解析器。
 * @returns {void}
 */
function addImportBinding(bindings, edge, local, original, originsFor) {
  if (typeof local !== 'string' || !local || local === '*' || local.startsWith('default:')) return
  let locals = bindings.get(edge.from)
  if (!locals) {
    locals = new Map()
    bindings.set(edge.from, locals)
  }
  const entry = locals.get(local) ?? { paths: new Set(), names: new Set() }
  const origins = originsFor(edge.to, original)
  if (origins.length === 1) {
    // 唯一来源：barrel 仅是通道，真正定义可能位于下游文件
    entry.paths.add(origins[0].path)
    entry.names.add(origins[0].name)
  } else {
    // 多来源/解析失败：保留边目标与原名，不扩大候选
    entry.paths.add(edge.to)
    entry.names.add(original)
  }
  locals.set(local, entry)
}

/**
 * 登记一条导入边的全部本地绑定：`import { foo as bar }` 只把 bar 作为
 * 本地绑定（原名 foo 不是本文件可用名，若一并登记会为 foo 造出第二条
 * 目标、把同一个调用判成歧义）。
 * @param {{from:string, to:string, symbols?:string[],
 *   aliases?:Array<{from?:string, to?:string}>}} edge - 导入边。
 * @param {Map<string, Map<string, {paths:Set<string>, names:Set<string>}>>} bindings
 *   导入绑定总表。
 * @param {(barrel:string, name:string)=>Array<{path:string, name:string}>} originsFor
 *   再导出来源解析器。
 * @returns {void}
 */
function collectEdgeSymbols(edge, bindings, originsFor) {
  const aliases = Array.isArray(edge.aliases) ? edge.aliases : []
  for (const name of Array.isArray(edge.symbols) ? edge.symbols : []) {
    if (typeof name !== 'string' || !name || name === '*' || name.startsWith('default:')) continue
    const renamed = aliases.filter(alias => alias && alias.from === name)
    if (renamed.length === 0) addImportBinding(bindings, edge, name, name, originsFor)
    for (const alias of renamed) addImportBinding(bindings, edge, alias.to, name, originsFor)
  }
}

/**
 * 模块对象别名：`import a.b.c as alias` / `import impl as mod`（Python 的
 * dotted 与单段模块导入、Dart `import 'm.dart' as p`、Rust `use m as p`
 * 等，边 symbols 为空——模块导入不携带具名符号）。alias 的本地名经
 * receiverScope 参与构造归因（`alias.Foo()` 限定到 alias 绑定的文件）、
 * 经 candidatesByHint 的模块分支收窄 receiver 调用（`alias.fn()` 限定到
 * 绑定文件的模块级同名定义）。具名符号别名（`import { foo as bar }`、
 * Kotlin `import Foo as Bar`）的边带 symbols，由 collectEdgeSymbols 按
 * 具名绑定登记，不进本函数——symbols 为空是"模块对象别名"的判据，
 * 单段/dotted 形态同判。
 * @param {{from?:string, to?:string, symbols?:string[],
 *   aliases?:Array<{from?:string, to?:string}>}} edge - 导入边。
 * @param {Map<string, Map<string, {paths:Set<string>, names:Set<string>}>>} bindings
 * @param {(barrel:string, name:string)=>Array<{path:string, name:string}>} originsFor
 * @returns {void}
 */
function collectModuleAliasBindings(edge, bindings, originsFor) {
  if (!Array.isArray(edge.aliases) || (Array.isArray(edge.symbols) && edge.symbols.length > 0)) return
  for (const alias of edge.aliases) {
    if (alias && typeof alias.to === 'string' && alias.to
      && typeof alias.from === 'string' && alias.from) {
      addImportBinding(bindings, edge, alias.to, alias.from, originsFor)
    }
  }
}

/**
 * 登记模块对象绑定（`import * as ns from './m'` 的 ns、`import m as
 * alias` 的 alias）：本地名绑定整个模块对象，成员调用（ns.fn()）与
 * 构造调用（new ns.Foo()）按目标文件收窄；不带原始导出名（命名空间
 * 没有单一导出名，再导出链延伸不适用）。
 * @param {Map<string, Map<string, {paths:Set<string>, names:Set<string>}>>} bindings
 *   导入绑定总表。
 * @param {{from:string, to:string}} edge - 导入边。
 * @param {string} local - 本地绑定名。
 * @returns {void}
 */
function addModuleObjectBinding(bindings, edge, local) {
  let locals = bindings.get(edge.from)
  if (!locals) {
    locals = new Map()
    bindings.set(edge.from, locals)
  }
  const entry = locals.get(local) ?? { paths: new Set(), names: new Set() }
  entry.paths.add(edge.to)
  locals.set(local, entry)
}

/**
 * 用文件级依赖边建立「调用方文件 → 本地绑定名 → 可能的目标文件」映射。
 *
 * 只取显式的具名导入与别名（`import { foo as bar }`、`use Foo as Bar`、
 * `from x import y as z` 等），再导出边上的 aliases 是导出名映射而非导入方
 * 的本地绑定，因此跳过；通配符导入没有本地名证据，同样跳过。一个本地名
 * 若从多个目标导入，保留所有可能目标（仍是候选收窄，而不是猜测唯一来源）。
 * 别名还记录原始导出名：本地调用 `bar()` 由此可找到 `foo` 的定义候选。
 * 导入指向 barrel 时，若现有再导出链解析出**唯一**来源，则把绑定延伸到
 * 真实定义文件与原名；多来源或解析失败保持边目标，不猜测。`import * as
 * ns` 的命名空间绑定（v82）与纯模块导入 `import config` 的模块对象绑定
 * （v102）不延伸再导出链——没有单一导出名。
 *
 * @param {Array<{from?:string, to?:string, kind?:string,
 *   symbols?:string[], aliases?:Array<{from?:string, to?:string}>,
 *   namespace?:string, moduleLocal?:string}>} [edges]
 *   索引的文件级依赖边。
 * @param {Array<object>} [files] - 索引文件，提供再导出链解析所需的符号表。
 * @returns {Map<string, Map<string, {paths:Set<string>, names:Set<string>}>>}
 *   每文件每本地名的可能目标文件与原始导出名。
 */
export function buildImportBindings(edges, files = []) {
  /** @type {Map<string, Map<string, {paths:Set<string>, names:Set<string>}>>} */
  const bindings = new Map()
  const originsFor = makeOriginResolver(edges, files)
  for (const edge of Array.isArray(edges) ? edges : []) {
    if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') continue
    // 再导出边的 aliases 描述 barrel 的导出名，不是本文件的调用绑定
    if (edge.kind === 'export-from' || edge.kind === 'reexport') continue
    collectModuleAliasBindings(edge, bindings, originsFor)
    collectEdgeSymbols(edge, bindings, originsFor)
    // `import * as ns from './m'`（v53 记录 namespace）：ns 绑定整个
    // 模块对象——仓库内目标时作为模块别名参与 receiver 收窄（v82）
    if (typeof edge.namespace === 'string' && edge.namespace) {
      addModuleObjectBinding(bindings, edge, edge.namespace)
    }
    // 纯模块导入（v102）：`import config` / `import config from './m'` 的
    // 本地名绑定整个模块对象——receiver 构造调用（`config.LLMConfig(...)`
    // ）按模块文件的类收窄
    if (typeof edge.moduleLocal === 'string' && edge.moduleLocal) {
      addModuleObjectBinding(bindings, edge, edge.moduleLocal)
    }
  }
  return bindings
}

/**
 * 判定 receiver 是否为自引用调用（this/super/self——由继承链处理，
 * 不走导入收窄）。
 * @param {string} receiver - 调用点的 receiver（空串表示 bare call）。
 * @returns {boolean} 自引用为 true。
 */
function isSelfReceiver(receiver) {
  return receiver === 'this' || receiver === 'super' || receiver === 'self'
}

/**
 * 收窄提示词：限定调用用 receiverType（缺省回退 receiver 本身），
 * bare call 用被调用名。
 * @param {{name?:string, receiverType?:string}} site - 调用点。
 * @param {string} receiver - 调用点的 receiver。
 * @returns {string[]} 提示词列表（单元素）。
 */
function narrowingHints(site, receiver) {
  return receiver
    ? [typeof site.receiverType === 'string' && site.receiverType ? site.receiverType : receiver]
    : [site.name]
}

/**
 * 按单个提示词收窄候选：bare call 只按导入目标路径过滤；限定调用若为
 * 类接收者则要求类确实在导入目标文件中声明（避免把 barrel 的间接再导出
 * 误判成定义），若为模块别名接收者则取唯一导入文件中的模块级同名定义。
 * @param {Array<{path:string, line:number, parent?:string, name?:string}>} candidates
 *   同名定义候选。
 * @param {string} hint - 收窄提示词（receiver/类型名或被调用名）。
 * @param {{paths:Set<string>, names:Set<string>}} entry - 该提示词的导入绑定。
 * @param {string} receiver - 调用点的 receiver（空串表示 bare call）。
 * @param {Map<string, Set<string>>} classPaths - 类名 → 声明文件集合。
 * @returns {Array<{path:string, line:number, parent?:string, name?:string}>|null}
 *   收窄后的候选；提示词不适用（类未本地声明/无交集）时返回 null。
 */
function candidatesByHint(candidates, hint, entry, receiver, classPaths) {
  if (!receiver) {
    return candidates.filter(candidate => entry.paths.has(candidate.path))
  }
  const declared = classPaths.get(hint)
  if (declared && declared.size > 0) {
    const allowed = new Set([...entry.paths].filter(target => declared.has(target)))
    if (allowed.size === 0) return null
    return candidates.filter(candidate => candidate.parent === hint && allowed.has(candidate.path))
  }
  // 模块别名接收者（`from pkg import mod as alias` / `import pkg.mod as
  // alias`）：`alias.fn()` 的可能目标是**唯一导入文件**里的模块级同名
  // 定义。仓库里存在同名 class 时保持原口径（类名巧合不猜），绑定多来源
  // 或目标文件没有模块级同名定义时同样不收窄——只缩小候选，不造候选。
  if (classPaths.has(hint) || entry.paths.size !== 1) return null
  const target = [...entry.paths][0]
  const moduleLevel = candidates.filter(candidate => !candidate.parent && candidate.path === target)
  return moduleLevel.length > 0 ? moduleLevel : null
}

/**
 * 按导入来源收窄同名候选：bare call 用被调用名，限定调用用 receiver 类型或
 * receiver 本身对应的类。收窄失败一律保留原候选，由歧义规则拒绝建边。
 * @param {Array<{path:string, line:number, parent?:string, name?:string}>} candidates - 同名定义。
 * @param {{name:string, receiver?:string, receiverType?:string}} site - 调用点。
 * @param {Map<string, {paths:Set<string>, names:Set<string>}>|undefined} bindings
 *   本文件的导入绑定。
 * @param {Map<string, Set<string>>} classPaths - 类名 → 声明该类的文件路径。
 * @returns {Array<{path:string, line:number, parent?:string, name?:string}>} 收窄后的候选。
 */
function narrowByImports(candidates, site, bindings, classPaths) {
  if (!bindings || bindings.size === 0) return candidates
  const receiver = typeof site.receiver === 'string' ? site.receiver : ''
  // this/super/self 由继承链处理；命名空间/外部对象调用也没有可靠的导入绑定名
  if (isSelfReceiver(receiver)) return candidates
  for (const hint of narrowingHints(site, receiver)) {
    const entry = bindings.get(hint)
    if (!entry || entry.paths.size === 0) continue
    const narrowed = candidatesByHint(candidates, hint, entry, receiver, classPaths)
    if (narrowed && narrowed.length > 0 && narrowed.length < candidates.length) return narrowed
  }
  return candidates
}

/**
 * 建造可调用定义表与全量符号名集合（供归因候选与外部调用守卫）。
 * knownNames 收录全部符号名（含 class/type/enum/variable）；
 * definitions 只收函数/方法（CALLABLE_KINDS），按名分组。
 * @param {object[]} entries - 索引文件条目（已剔除非法条目的同形态列表）。
 * @returns {{definitions:Map<string, Array<{path:string, line:number, parent?:string, name:string}>>,
 *   knownNames:Set<string>}} 定义表与符号名集合。
 */
function buildCallDefinitions(entries) {
  /** @type {Map<string, Array<{path:string, line:number, parent?:string, name:string}>} */
  const definitions = new Map()
  /** @type {Set<string>} 所有符号名（含 class/type/enum/variable），供外部调用守卫 */
  const knownNames = new Set()
  for (const file of entries) {
    if (!file || typeof file.path !== 'string') continue
    for (const sym of file.symbols ?? []) {
      if (typeof sym?.name === 'string') knownNames.add(sym.name)
      if (!sym || !CALLABLE_KINDS.has(sym.kind) || typeof sym.name !== 'string') continue
      const list = definitions.get(sym.name) ?? []
      list.push({
        path: file.path,
        line: sym.line,
        name: sym.name,
        ...(typeof sym.parent === 'string' ? { parent: sym.parent } : {}),
      })
      definitions.set(sym.name, list)
    }
  }
  return { definitions, knownNames }
}

/**
 * 收集继承声明的候选基类表：只收同名类恰好一条声明且基类在仓库内有
 * class 定义的条目——带点基类一律不进本地收窄，避免与仓库内同名类串线；
 * 外部接口/第三方基类没有本地方法可归因，当祖先只会制造误报。
 * @param {object[]} entries - 索引文件条目。
 * @returns {Map<string, string[]>} 类名 → 基类候选列表。
 */
function collectInheritanceCandidates(entries) {
  /** @type {Map<string, string[]>} */
  const inheritanceCandidates = new Map()
  for (const file of entries) {
    // 与 buildCallDefinitions/buildReceiverOriginsTable 同口径：非法条目
    // （不可信/陈旧索引）跳过，不在此处崩溃
    if (!file || typeof file.path !== 'string') continue
    for (const rel of file.classInheritance ?? []) {
      if (!rel || typeof rel.name !== 'string' || typeof rel.base !== 'string') continue
      // 带点基类要么是索引外类型（unittest.TestCase），要么是仓库内模块的类
      // （pkg.base.Base）。后者无法在本地继承图里按名字验证，因此一律不进
      // 本地收窄，避免与仓库内同名类串线
      if (typeof rel.module === 'string' && rel.module) continue
      const list = inheritanceCandidates.get(rel.name) ?? []
      list.push(rel.base)
      inheritanceCandidates.set(rel.name, list)
    }
  }
  return inheritanceCandidates
}

/**
 * 收集类名集合与类名 → 声明文件集合（供构造归因与导入收窄共用）。
 * @param {object[]} entries - 索引文件条目。
 * @returns {{classNames:Set<string>, classPaths:Map<string, Set<string>>}}
 *   类名集合与类路径表。
 */
function collectClassNamesAndPaths(entries) {
  const classNames = new Set()
  /** @type {Map<string, Set<string>>} */
  const classPaths = new Map()
  for (const file of entries) {
    if (!file || typeof file.path !== 'string') continue
    for (const sym of file.symbols ?? []) {
      if (sym && sym.kind === 'class' && typeof sym.name === 'string') {
        classNames.add(sym.name)
        const paths = classPaths.get(sym.name) ?? new Set()
        paths.add(file.path)
        classPaths.set(sym.name, paths)
      }
    }
  }
  return { classNames, classPaths }
}

/**
 * 由候选基类表与类名集合解析本地继承图：基类唯一且确实在仓库内声明
 * 才建边。
 * @param {Map<string, string[]>} inheritanceCandidates - 类名 → 基类候选。
 * @param {Set<string>} classNames - 仓库内的类名集合。
 * @returns {Map<string, string>} 本地继承图（类名 → 基类名）。
 */
function resolveLocalInheritance(inheritanceCandidates, classNames) {
  /** @type {Map<string, string>} */
  const inheritance = new Map()
  for (const [name, bases] of inheritanceCandidates) {
    if (bases.length === 1 && classNames.has(bases[0])) inheritance.set(name, bases[0])
  }
  return inheritance
}

/**
 * 建造继承收窄三表：本地继承图（只收同名类恰好一条声明且基类在仓库内有
 * class 定义的条目——带点基类一律不进本地收窄，避免与仓库内同名类串线；
 * 外部接口/第三方基类没有本地方法可归因，当祖先只会制造误报）、类名集合
 * 与类名 → 声明文件集合（供构造归因与导入收窄共用）。
 * @param {object[]} entries - 索引文件条目。
 * @returns {{inheritance:Map<string, string>, classNames:Set<string>,
 *   classPaths:Map<string, Set<string>>}} 继承图、类名集合、类路径表。
 */
function buildInheritanceTables(entries) {
  const inheritanceCandidates = collectInheritanceCandidates(entries)
  const { classNames, classPaths } = collectClassNamesAndPaths(entries)
  const inheritance = resolveLocalInheritance(inheritanceCandidates, classNames)
  return { inheritance, classNames, classPaths }
}

/**
 * 建造赋值来源表：文件 → (作用域名\0变量名) → 生产者链，供 receiver 外部证明查询。
 * @param {object[]} entries - 索引文件条目。
 * @returns {Map<string, Map<string, {name:string, producer:string, producers:string[]}>>} 来源表。
 */
function buildReceiverOriginsTable(entries) {
  /** @type {Map<string, Map<string, {name:string, producer:string, producers:string[]}>>} */
  const receiverOrigins = new Map()
  for (const file of entries) {
    if (!file || typeof file.path !== 'string' || !Array.isArray(file.receiverOrigins)) continue
    const map = new Map()
    for (const origin of file.receiverOrigins) {
      if (!origin || typeof origin.name !== 'string' || typeof origin.producer !== 'string' || !origin.producer) continue
      const owner = typeof origin.owner === 'string' ? origin.owner : ''
      const producers = Array.isArray(origin.producers)
        ? origin.producers.filter(item => typeof item === 'string' && item)
        : [origin.producer]
      if (producers.length === 0) continue
      map.set(`${owner}\u0000${origin.name}`, {
        name: origin.name, producer: origin.producer, producers,
        // 纯引用标记（`orig = Class.method`）随记录透传，供引用归因使用
        ...(origin.ref === true ? { ref: true } : {}),
      })
    }
    if (map.size > 0) receiverOrigins.set(file.path, map)
  }
  return receiverOrigins
}

/**
 * 导入来源外部证明：这个名字在本文件里绑定到索引外的导入（或 receiver
 * 是外部模块对象，含 `import x` 直接绑定的模块名 / 多段 receiver 的链根），
 * 那么它既不是仓库符号、也不该被仓库里同名定义认领。
 * @param {{names:Set<string>, boundModules?:Set<string>}|undefined} externalInfo - 本文件的外部导入证据。
 * @param {{name:string}} site - 调用点。
 * @param {string} receiver - 调用点 receiver（空串=裸调用）。
 * @param {string} chainRoot - 多段 receiver 的链根（无则空串）。
 * @returns {boolean} 命中外部导入证据。
 */
function isExternalReceiverBinding(externalInfo, site, receiver, chainRoot) {
  if (!externalInfo) return false
  if (receiver) {
    return externalInfo.names.has(receiver) || externalInfo.boundModules?.has(receiver)
      || Boolean(chainRoot && (externalInfo.names.has(chainRoot) || externalInfo.boundModules?.has(chainRoot)))
  }
  return externalInfo.names.has(site.name)
}

/**
 * 构造调用归因：无函数/方法候选的裸 Foo() 或模块限定的 `ex.Foo()` 可能是
 * 实例化仓库内类。类符号本身即归因目标（影响面按类名匹配，实例化点就是
 * 类的使用证据）；本地定义优先，其次导入绑定（含 barrel 唯一来源）收窄，
 * 仍不唯一则歧义。receiver 形态只在 receiverScope 唯一文件内找类——其余
 * receiver（self/局部变量/外部库）调用方不进入本函数（receiverScope 为 null）。
 * @param {{name:string}} site - 调用点。
 * @param {{paths:Set<string>, names:Set<string>}|undefined} binding - 裸调用的导入绑定。
 * @param {{paths:Set<string>|null}} receiverScope - receiver 限定的候选文件集（null=不限）。
 * @param {Map<string, Set<string>>} classPaths - 类名 → 声明文件集合。
 * @param {{path:string}} file - 调用点所在文件条目。
 * @returns {{target:{path:string,name:string}}|{ambiguous:true}|null}
 *   唯一构造目标 / 歧义 / 无类候选（交回上层按未解析处理）。
 */
function resolveConstructorTarget({ site, binding, receiverScope, classPaths, file }) {
  const ctorNames = new Set([site.name])
  if (binding) for (const original of binding.names) ctorNames.add(original)
  /** @type {Array<{path:string, name:string}>} */
  let ctorPool = []
  for (const name of ctorNames) {
    for (const ctorPath of classPaths.get(name) ?? []) {
      if (!receiverScope.paths || receiverScope.paths.has(ctorPath)) {
        ctorPool.push({ path: ctorPath, name })
      }
    }
  }
  if (ctorPool.length === 0) return null
  const localCtor = ctorPool.filter(candidate => candidate.path === file.path)
  if (localCtor.length > 0) ctorPool = localCtor
  if (ctorPool.length > 1 && binding) {
    const allowed = ctorPool.filter(candidate => binding.paths.has(candidate.path))
    if (allowed.length > 0 && allowed.length < ctorPool.length) ctorPool = allowed
  }
  // 同一（文件，类名）可能经本地名与别名原名各命中一次，去重后再判唯一
  const uniq = [...new Map(ctorPool.map(candidate => [`${candidate.path}\u0000${candidate.name}`, candidate])).values()]
  if (uniq.length === 1) return { target: uniq[0] }
  return { ambiguous: true }
}

/**
 * 导入别名把候选 widening 到原始定义名（`import { foo as bar }` 后调用
 * `bar()` 的真实候选是 `foo` 的定义）。绑定文件的模块顶层别名赋值
 * （`alias = original`，v90）继续解析到 original 的定义——调用方只导入
 * 别名、没有本地赋值时，bare 调用经此回退归因到真实定义。
 * @param {object[]} candidates - 候选数组（引用传递，原地追加）。
 * @param {object|undefined} binding - 调用名的导入绑定。
 * @param {object} site - 调用点（需 name）。
 * @param {Map<string, object[]>} definitions - 名称 → 定义条目表。
 * @param {object} [ctx] - 解析上下文（fileBindings/receiverOrigins，别名回退用）。
 * @param {{path:string}} [file] - 调用点所属文件（别名回退用）。
 * @returns {void}
 */
function widenCandidatesByBinding(candidates, binding, site, definitions, ctx, file) {
  if (!binding) return
  for (const original of binding.names) {
    if (original === site.name) continue
    candidates.push(...(definitions.get(original) ?? []))
  }
  // 别名回退（v90）：原名与调用名相同（无 `as` 别名）且未命中时，
  // 绑定文件里的 `alias = original` 模块顶层赋值继续解析
  if (candidates.length === 0 && ctx && file) {
    candidates.push(...bareReferenceCandidates(site.name, file, ctx))
  }
}

/**
 * 类方法引用候选：`Class.method` 的链根是仓库类时，取该类**声明文件**中的
 * 同名方法（同名类在多个文件各自声明时全部保留，交由上层判歧义）。
 * @param {string} root - 链根类名。
 * @param {string} member - 方法名。
 * @param {object} ctx - 解析上下文（classPaths/definitions）。
 * @returns {Array<{path:string, name:string, parent?:string}>} 方法候选。
 */
function classMethodCandidates(root, member, ctx) {
  const classFiles = ctx.classPaths?.get(root)
  if (!classFiles || classFiles.size === 0) return []
  return (ctx.definitions.get(member) ?? []).filter(candidate =>
    candidate.parent === root && classFiles.has(candidate.path))
}

/**
 * 模块成员引用候选：`mod.fn` 的链根经导入绑定唯一解析到仓库文件时，取该
 * 文件的模块级同名定义（成员名不受 `import x as mod` 别名影响）。
 * @param {string} root - 链根（模块的本地绑定名）。
 * @param {string} member - 被引用的成员名。
 * @param {object} ctx - 解析上下文（fileBindings/definitions）。
 * @returns {Array<{path:string, name:string}>} 模块级函数候选。
 */
function moduleMemberCandidates(root, member, ctx) {
  const binding = ctx.fileBindings?.get(root)
  if (!binding || binding.paths.size !== 1) return []
  const target = [...binding.paths][0]
  return (ctx.definitions.get(member) ?? []).filter(candidate =>
    candidate.path === target && !candidate.parent)
}

/** 跨文件别名解析的最大深度（`a = b` / `b = c` 链）。 */
const MAX_ALIAS_DEPTH = 2

/**
 * 裸标识符引用候选：本文件定义优先，其次导入绑定（按原名）指向的定义。
 * 绑定文件内的模块顶层别名赋值（`alias = original`，origin 记录 producer
 * 为裸标识符）继续解析到 original 的定义（v90）——如 _m1_metrics 的
 * `_suite_has_effective_pass = suite_has_effective_pass`，调用方导入
 * 别名后 bare 调用归因到真实定义。深度上限防循环别名。
 * @param {string} name - 被引用的标识符。
 * @param {{path:string}} file - 引用所在文件。
 * @param {object} ctx - 解析上下文（definitions/fileBindings/receiverOrigins）。
 * @param {number} [depth] - 别名解析深度（内部递归用）。
 * @returns {Array<{path:string, name:string, parent?:string}>} 符号候选。
 */
function bareReferenceCandidates(name, file, ctx, depth = 0) {
  const local = (ctx.definitions.get(name) ?? []).filter(candidate => candidate.path === file.path)
  if (local.length > 0) return local
  const binding = ctx.fileBindings?.get(name)
  if (!binding || binding.paths.size === 0) {
    // 递归调用（v90 别名解析）传入的是目标文件路径——绑定按目标文件查
    // 全局导入绑定表（ctx.fileBindings 只是当前文件的视图）
    if (depth > 0 && ctx.importBindings) {
      const targetBinding = ctx.importBindings.get(file.path)?.get(name)
      if (targetBinding && targetBinding.paths.size > 0) {
        return resolveViaBinding(name, targetBinding, ctx, depth)
      }
    }
    return []
  }
  return resolveViaBinding(name, binding, ctx, depth)
}

/**
 * 经一条导入绑定解析裸标识符候选：绑定文件内的模块顶层别名赋值
 * （`alias = original`，origin 记录 producer 为裸标识符）继续解析到
 * original 的定义。深度上限防循环别名。
 * @param {string} name - 被引用的标识符。
 * @param {{paths:Set<string>, names:Set<string>}} binding - 导入绑定。
 * @param {object} ctx - 解析上下文。
 * @param {number} depth - 别名解析深度。
 * @returns {Array<{path:string, name:string, parent?:string}>} 符号候选。
 */
function resolveViaBinding(name, binding, ctx, depth) {
  const names = binding.names && binding.names.size > 0 ? [...binding.names] : [name]
  const found = []
  for (const original of names) {
    for (const candidate of ctx.definitions.get(original) ?? []) {
      if (binding.paths.has(candidate.path)) found.push(candidate)
    }
  }
  // 跨文件别名解析（v90）：绑定文件里 `alias = original` 的模块顶层
  // 赋值（origin 记录 producer 为裸标识符）——继续解析到 original 的定义
  if (depth < MAX_ALIAS_DEPTH) {
    for (const path of binding.paths) {
      const origins = ctx.receiverOrigins?.get(path)
      if (!origins) continue
      for (const origin of origins.values()) {
          if (origin.name !== name || origin.ref !== true) continue
          const producer = typeof origin.producer === 'string' ? origin.producer : ''
          if (!producer || producer.includes('.')) continue
          found.push(...bareReferenceCandidates(producer, { path }, ctx, depth + 1))
        }
    }
  }
  return found
}

/**
 * 闭包链上溯（v97）：沿调用点作用域的父链找根名的绑定作用域——spy 模式
 * （引用赋值在更外层函数，如 _spy_build → test_kwargs_passed_to_build_prompt）。
 * 防环（v91 口径）。
 * @param {string} root - 根名。
 * @param {string} owner - 调用点作用域名。
 * @param {Map<string, object>} origins - 文件来源表。
 * @param {object[]} scopes - 作用域链。
 * @param {(record:object)=>string|null} inferOne - 单条记录的类推断。
 * @returns {string} 推断的类名（空串=未命中）。
 */
function closureChainInference(root, owner, origins, scopes, inferOne) {
  let current = scopes.find(s => s.name === owner && (s.kind === 'function' || s.kind === 'method'))
  if (!current) return ''
  const seen = new Set([current])
  let parent = enclosingParent(scopes, current)
  while (parent !== null) {
    if (parent.kind !== 'function' && parent.kind !== 'method') break
    if (seen.has(parent)) break
    seen.add(parent)
    const inferred = inferOne(origins.get(`${parent.name}\u0000${root}`))
    if (inferred !== null) return inferred
    parent = enclosingParent(scopes, parent)
  }
  return ''
}

/**
 * 全作用域扫描（v92 口径）：仅当全部可解析记录推断出同一类时采用；
 * owner 优先模式下无关作用域的记录（解析不到类）不参与放弃判定。
 * @param {Map<string, object>} origins - 文件来源表。
 * @param {(record:object)=>string|null} inferOne - 单条记录的类推断。
 * @param {string} owner - 调用点作用域（空串=无）。
 * @returns {string} 推断的类名（空串=无证据）。
 */
function fullScopeInference(origins, inferOne, owner) {
  const inferred = new Set()
  for (const record of origins.values()) {
    const parsed = inferOne(record)
    if (parsed === null) {
      if (owner) continue // 调用点作用域优先模式下，无关作用域的记录不参与
      return '' // 无 owner 时：一条记录解析不到类——保守放弃
    }
    inferred.add(parsed)
  }
  return inferred.size === 1 ? [...inferred][0] : ''
}

/**
 * 工厂返回类型查找（v103）：producer 是裸函数名（工厂函数）时查函数体
 * `return ClassName(...)` 的返回类——receiver/链根推断的类型证据。
/**
 * 全局工厂表（v105）：按文件表合并 producer 名 → 返回类集合——同名函数
 * 多文件定义返回不同类时集合多于一（保守不用）。
 * @param {Map<string, Map<string, string>>} factoryTypes - 文件 → 工厂表。
 * @returns {Map<string, Set<string>>} producer 名 → 跨文件返回类集合。
 */
function buildFactoryTypesByName(factoryTypes) {
  const out = new Map()
  for (const perFile of factoryTypes.values()) {
    for (const [name, cls] of perFile) {
      if (!out.has(name)) out.set(name, new Set())
      out.get(name).add(cls)
    }
  }
  return out
}

/**
 * 工厂返回类型查找（v103/v105）：producer 是裸函数名（工厂函数）时查
 * 返回类——站点文件表优先（v103），未命中回退全局表（v105：工厂函数与
 * 引用跨文件）。同名函数多文件返回不同类时全局集合多于一——保守不用。
 * @param {string} producer - 来源记录的 producer 链。
 * @param {string} filePath - 引用所在文件。
 * @param {object} ctx - 解析上下文（factoryTypes/factoryTypesByName/classPaths）。
 * @returns {string} 返回类名（空串=非工厂或无返回类）。
 */
function factoryTypeFor(producer, filePath, ctx) {
  if (typeof producer !== 'string' || producer.includes('.')) return ''
  const local = ctx.factoryTypes?.get(filePath)?.get(producer)
  if (local && ctx.classPaths.has(local)) return local
  const global = ctx.factoryTypesByName?.get(producer)
  if (global && global.size === 1) {
    const [cls] = global
    return ctx.classPaths.has(cls) ? cls : ''
  }
  return ''
}

/**
 * 引用链根的类型推断（v92，v96 起按调用点作用域优先，v97 起闭包链
 * 上溯）：`analyzer.build_prompt` 的链根 `analyzer` 是构造实例
 * （`analyzer = LLMAnalyzerBase(...)`）——经其来源记录（producer 链命中的
 * 仓库类名）推断类型类。优先扫描调用点作用域（owner）内的记录（同名根在
 * 不同作用域绑到不同类时——跨作用域全查会保守放弃，而调用点所在作用域
 * 的绑定才是相关证据）；该作用域无记录时沿闭包父链上溯找绑定作用域（v97——
 * spy 模式：引用赋值在更外层函数）；仍未命中时回退全作用域扫描。
 * @param {string} root - 链根名。
 * @param {{path:string}} file - 引用所在文件。
 * @param {object} ctx - 解析上下文（receiverOrigins/classPaths）。
 * @param {string} [owner] - 调用点/引用所在作用域名（优先扫描）。
 * @returns {string} 推断的类名（空串=无证据）。
 */
function inferClassFromInstanceRoot(root, file, ctx, owner = '') {
  if (!root || ctx.classPaths?.has(root)) return ''
  const origins = ctx.receiverOrigins?.get(file.path)
  if (!origins) return ''
  const inferOne = (record) => {
    if (!record || record.name !== root || typeof record.producer !== 'string') return null
    const parsed = parseProducerChain(record.producer)
    if (!parsed) return null
    // v101：`new ClassName(...)` 的 chain（剥 new 后）即类名——构造调用
    // 是有效的类型证据（`analyzer = new Class(...)` 的类型即 Class）
    if (ctx.classPaths.has(parsed.chain)) return parsed.chain
    // v103：工厂函数（producer 是裸函数名）：查函数体返回类
    return factoryTypeFor(record.producer, file.path, ctx) || null
  }
  // 优先调用点作用域：仅该作用域的记录参与（不一致即放弃——作用域内
  // 的绑定是唯一相关证据）
  if (owner) {
    const scoped = inferOne(origins.get(`${owner}\u0000${root}`))
    if (scoped !== null) return scoped
    // v97：闭包链上溯——调用点作用域无记录时沿父链找绑定作用域
    const scopes = ctx.scopeChains?.get(file.path)
    if (scopes) {
      const chained = closureChainInference(root, owner, origins, scopes, inferOne)
      if (chained) return chained
    }
    // 闭包链未命中：回退全作用域扫描（v92 口径）
  }
  return fullScopeInference(origins, inferOne, owner)
}

/**
 * 两段链的归因（v87/v92/v93 合并分支）：类方法 → 实例根类型推断 →
 * 动态导入模块 → 模块成员。
 * @param {string} root - 链根名。
 * @param {string} member - 成员名。
 * @param {{path:string}} file - 引用所在文件。
 * @param {object} ctx - 解析上下文。
 * @returns {Array<{path:string, name:string, parent?:string}>} 候选。
 */
function twoSegmentCandidates(root, member, file, ctx, owner = '') {
  const methods = classMethodCandidates(root, member, ctx)
  if (methods.length > 0) return methods
  // v92：链根是实例名（`analyzer.build_prompt`）——经来源记录推断其
  // 类型类，归因到该类的同名方法（v96：owner=调用点作用域）
  const inferred = inferClassFromInstanceRoot(root, file, ctx, owner)
  if (inferred) {
    const inferredMethods = classMethodCandidates(inferred, member, ctx)
    if (inferredMethods.length > 0) return inferredMethods
  }
  // v93：链根是动态导入实例（`gen = import_module("pkg.mod")`）——
  // 按模块文件的顶层定义归因
  const dynModule = dynamicModuleCandidates({ name: member }, root, file, ctx)
  if (dynModule) return dynModule
  return moduleMemberCandidates(root, member, ctx)
}

function referenceTargetCandidates(producer, file, ctx, owner = '') {
  const parsed = parseProducerChain(producer)
  if (!parsed || parsed.ctor) return []
  const segments = parsed.chain.split('.')
  if (segments.length === 1) return bareReferenceCandidates(segments[0], file, ctx)
  if (segments.length === 2) return twoSegmentCandidates(parsed.root, segments[1], file, ctx, owner)
  // `mod.Class.method`（v87）：链根经唯一导入绑定解析到仓库文件，中段是
  // 该文件声明的类——归因该类在绑定文件中的同名方法；绑定多来源、类不在
  // 绑定文件（包代表文件与定义文件分离）或无同名方法时保持未解析
  if (segments.length === 3) {
    const binding = ctx.fileBindings?.get(segments[0])
    if (!binding || binding.paths.size !== 1) return []
    const target = [...binding.paths][0]
    const classFiles = ctx.classPaths?.get(segments[1])
    if (!classFiles || !classFiles.has(target)) return []
    return (ctx.definitions.get(segments[2]) ?? [])
      .filter(candidate => candidate.parent === segments[1] && candidate.path === target)
  }
  return []
}

/**
 * 按一条纯引用来源记录归因候选池：ref 标记成立时，每条生产者都解析出
 * 目标（`referenceTargetCandidates`），全部目标的并集替换候选池——同名
 * 仓库候选是变量名巧合，引用来源的证据更强；任一绑定解析不到则放弃归因，
 * 不拿半条证据猜。
 * @param {Array<{path:string, parent?:string, name:string}>} candidates
 *   候选数组（引用传递：找到引用目标时整体替换）。
 * @param {{ref?:boolean, producer?:string, producers?:string[]}|null|undefined} origin
 *   按调用点作用域查到的来源记录。
 * @param {{path:string}} file - 所属文件条目。
 * @param {object} ctx - 解析上下文（classPaths/fileBindings/definitions）。
 * @returns {boolean} 完成归因替换时为 true。
 */
function attributeViaReferenceOrigin(candidates, origin, file, ctx, owner = '') {
  if (!origin?.ref || typeof origin.producer !== 'string') return false
  const producers = Array.isArray(origin.producers) && origin.producers.length > 0
    ? origin.producers : [origin.producer]
  const found = []
  for (const producer of producers) {
    const targets = referenceTargetCandidates(producer, file, ctx, owner)
    // 任一绑定解析不到：引用证据链不完整，保持同名候选原口径
    if (targets.length === 0) return false
    found.push(...targets)
  }
  const unique = [...new Map(found.map(item =>
    [`${item.path}\u0000${item.parent ?? ''}\u0000${item.name}`, item])).values()]
  if (unique.length === 0) return false
  candidates.length = 0
  candidates.push(...unique)
  return true
}

/**
 * 类名 receiver 的跨文件类属性归因：`ExecutorAgent._extract_x(...)`
 * 的类属性绑定记录（v84）落在**声明文件**的来源表里——按调用方对
 * receiver 的导入绑定定位声明文件（多文件声明不给证据），跨文件查
 * 类属性记录，归因上下文用声明文件的来源表与导入绑定（引用在声明
 * 文件作用域内可见）。
 * @param {Array<{path:string, parent?:string, name:string}>} candidates
 *   候选数组（引用传递）。
 * @param {{name:string, receiver:string}} site - 调用点。
 * @param {object} ctx - 解析上下文（fileBindings/receiverOrigins/importBindings）。
 * @returns {void}
 */
function classReceiverReferenceOrigin(candidates, site, ctx) {
  const binding = ctx.fileBindings?.get(site.receiver)
  if (!binding || binding.paths.size !== 1) return
  const declaring = [...binding.paths][0]
  const declaringOrigins = ctx.receiverOrigins?.get(declaring)
  if (!declaringOrigins) return
  attributeViaReferenceOrigin(candidates,
    lookupOrigin(declaringOrigins, site.name, site.receiver, ''),
    { path: declaring }, { ...ctx, fileBindings: ctx.importBindings?.get(declaring) })
}

/**
 * bare 调用、self/this/cls 属性调用与**仓库类名 receiver** 调用的
 * **纯引用来源**归因：
 * `orig = Class.method`（无调用括号的纯引用）后 `orig(...)` 直接调用该方法/
 * 函数本体；`self.handler = mod.fn` 后的 `self.handler(...)` 同理由属性名
 * （调用名）的纯引用来源归因（属性名按调用点作用域查：方法内局部绑定
 * 优先，其次所属类的属性记录，最后模块顶层）；`ExecutorAgent._extract_x(...)`
 * 的类名 receiver：类属性绑定记录（v84）落在声明文件的来源表，按调用方
 * 对 receiver 的导入绑定定位声明文件后跨文件查（归因上下文用声明文件的
 * 来源表与导入绑定——引用在声明文件作用域内可见）。
 * ① 链根是仓库类（`LLMAnalyzerBase.__init__` → 该类声明文件里的
 * __init__ 方法）；② 链根经唯一导入绑定解析到仓库模块
 * （`cli_app._doctor_run_probe_matrix` → 该文件的模块级函数）；③ 裸标识符
 * 引用（`cb = handler` → 本文件定义或导入绑定指向的符号）。
 * `orig = Class.method()`（调用结果）不带 ref 标记，仍走原口径（orig 调的
 * 是返回值，语义不同）。非 self/this/cls receiver 且非仓库类名
 * （含 `self.a.b.handler` 这类嵌套属性链 receiver 是中间段的形态）
 * 保持原口径。
 * @param {Array<{path:string, parent?:string, name:string}>} candidates
 *   候选数组（引用传递：找到引用目标时整体替换）。
 * @param {{name:string, receiver?:string, owner?:string, ownerParent?:string,
 *   receiverChain?:string}} site - 调用点（bare / self/this/cls / 类名 receiver）。
 * @param {{path:string}} file - 所属文件条目。
 * @param {object} ctx - 解析上下文（receiverOrigins/classPaths/fileBindings/definitions）。
 * @returns {void}
 */

function applyReferenceOriginCandidates(candidates, site, file, ctx) {
  const fileOrigins = ctx.receiverOrigins?.get(file.path)
  if (!fileOrigins && !ctx.classPaths) return
  const owner = typeof site.owner === 'string' ? site.owner : ''
  const parent = typeof site.ownerParent === 'string' ? site.ownerParent : ''
  const receiver = typeof site.receiver === 'string' ? site.receiver : ''
  if (receiver === 'self' || receiver === 'this' || receiver === 'cls') {
    // receiver 为 self/this/cls（单段自引用 receiver，`self.handler = mod.fn`
    // 后的 self.handler(...)）：属性名是调用名，按调用点作用域查纯引用来源，
    // 归因到被引用的符号本体（属性绑定记录的 owner 是所属类——传 parent
    // 作作用域证据）
    attributeViaReferenceOrigin(candidates,
      lookupOrigin(fileOrigins, site.name, owner, parent), file, ctx, parent)
    return
  }
  if (receiver && ctx.classPaths?.has(receiver)) {
    // receiver 为仓库类名：跨文件查声明文件的类属性来源记录
    classReceiverReferenceOrigin(candidates, site, ctx)
    return
  }
  if (receiver) return
  // bare 调用：按调用名 + 所属作用域查来源（与 bareCallOriginIsExternal 同口径）
  attributeViaReferenceOrigin(candidates,
    lookupOrigin(fileOrigins, site.name, owner, parent), file, ctx, owner)
}

/**
 * 候选池两级收窄：先按父类链（super.method/方法重写归属），再按导入绑定
 * （receiver 经导入唯一解析到单文件时限定构造归因范围）。
 * 任一级只要严格缩小才采用，避免把多候选误降为零候选。
 * @param {object[]} pool - 当前候选池。
 * @param {object} site - 调用点。
 * @param {object} ctx - 解析上下文（inheritance/classPaths/importBindings/fileBindings）。
 * @returns {object[]} 收窄后的候选池。
 */
function narrowCandidatePool(pool, site, ctx) {
  if (pool.length > 1) {
    const byParent = narrowByParent(pool, site, ctx.inheritance)
    if (byParent.length > 0 && byParent.length < pool.length) pool = byParent
  }
  if (pool.length > 1 && ctx.importBindings.size > 0) {
    const byImport = narrowByImports(pool, site, ctx.fileBindings, ctx.classPaths)
    if (byImport.length > 0 && byImport.length < pool.length) pool = byImport
  }
  return pool
}

/**
 * 构造归因（裸类名调用解析到唯一类符号）：仅在无函数/方法候选且具备
 * receiver 模块限定证据时尝试。
 * @param {object[]} candidates - 候选数组（非空则不尝试构造归因）。
 * @param {object|null} receiverScope - receiver 的模块限定证据（null=无证据）。
 * @param {object} site - 调用点。
 * @param {object|undefined} binding - 调用名的导入绑定。
 * @param {Map<string, Set<string>>} classPaths - 类名 → 定义文件路径集合。
 * @param {object} file - 所属文件条目。
 * @returns {{target:object}|{ambiguous:true}|null} 解析结果。
 */
function resolveCtorTarget(candidates, receiverScope, site, binding, classPaths, file) {
  if (candidates.length > 0 || !receiverScope) return null
  const ctor = resolveConstructorTarget({ site, binding, receiverScope, classPaths, file })
  if (ctor?.target) return { target: ctor.target }
  if (ctor?.ambiguous) return { ambiguous: true }
  return null
}

/**
 * bare 调用的来源外部证明：调用名在所属作用域（经闭包捕获回溯到外层）
 * 有来源绑定，且该绑定的 producer 链经 producerProof 判为索引外
 * （`h = React.createElement` 的 React 是外部模块绑定、`{ useState } = React`
 * 同理）。无来源或来源不可证时返回 false，保持候选枚举的原口径。
 * @param {{name:string, owner?:string, ownerParent?:string}} site - 调用点。
 * @param {{path:string, lang?:string}} file - 所属文件条目。
 * @param {object} ctx - 解析上下文（receiverOrigins/knownNames/classNames/externalInfo）。
 * @returns {boolean} 来源可证外部为 true。
 */
function bareCallOriginIsExternal(site, file, ctx) {
  if (!ctx.receiverOrigins) return false
  const fileOrigins = ctx.receiverOrigins.get(file.path)
  if (!fileOrigins) return false
  const owner = typeof site.owner === 'string' ? site.owner : ''
  const parent = typeof site.ownerParent === 'string' ? site.ownerParent : ''
  const origin = lookupOrigin(fileOrigins, site.name, owner, parent)
  if (!origin) return false
  return originIsExternal(origin, {
    lang: file.lang, knownNames: ctx.knownNames, classNames: ctx.classNames,
    info: ctx.externalInfo, origins: fileOrigins, owner: origin.owner,
  })
}

/**
 * 候选枚举前的导入/来源外部证明（bare 调用与 receiver 形态各一支）：
 * ① bare 调用在所属作用域有来源绑定且该绑定的 producer 链可证索引外
 * （`const h = React.createElement` 的 React 是外部模块绑定、
 * `{ useState } = React` 同理）；② receiver 或其链根是本文件的外部导入
 * 绑定名。任一命中即 external，其余形态保持原口径。
 * @param {{name:string, owner?:string, ownerParent?:string}} site - 调用点。
 * @param {string} receiver - 调用点的 receiver（空串为 bare 调用）。
 * @param {string} chainRoot - receiver 的链根（多段限定符）。
 * @param {{path:string, lang?:string}} file - 所属文件条目。
 * @param {object} ctx - 解析上下文（receiverOrigins/knownNames/classNames/externalInfo）。
 * @returns {boolean} 命中任一外部证明为 true。
 */
function externalByImportOrOriginEvidence(site, receiver, chainRoot, file, ctx) {
  if (!receiver && bareCallOriginIsExternal(site, file, ctx)) return true
  if (isExternalReceiverBinding(ctx.externalInfo, site, receiver, chainRoot)) return true
  // 跨文件再导出证明：bare 调用名/链根经导入绑定唯一解析到定义文件时，
  // 按定义文件的来源与外部绑定裁决
  return externalByCrossFileBinding(!receiver ? site.name : (chainRoot || receiver), ctx)
}

/**
 * 跨文件再导出的外部证明：名字经本文件的导入绑定唯一解析到仓库定义文件
 * F 时，按 F 的口径裁决——① F 该名字的模块级来源生产者链可证索引外
 * （`import { act } from './harness'` 而 harness 内 `act = React.act`）；
 * ② 该名字在 F 本身就是外部导入绑定（`import { React } from './harness'`
 * 而 harness 内 `import React from 'react'` 即外部模块对象）。多来源/
 * 非唯一绑定的名字不猜，保持候选枚举口径。
 * @param {string} name - bare 调用名或 receiver 链根（空串直接返回 false）。
 * @param {object} ctx - 解析上下文（fileBindings/externalImports/
 *   receiverOrigins/fileLangByPath/knownNames/classNames）。
 * @returns {boolean} 定义文件侧可证外部为 true。
 */
function externalByCrossFileBinding(name, ctx) {
  if (!name) return false
  const binding = ctx.fileBindings?.get(name)
  if (!binding || binding.paths?.size !== 1) return false
  const target = [...binding.paths][0]
  const info = ctx.externalImports?.get(target) ?? null
  const names = (binding.names && binding.names.size > 0) ? [...binding.names] : [name]
  const origins = ctx.receiverOrigins?.get(target)
  const lang = ctx.fileLangByPath?.get(target) ?? ''
  for (const original of names) {
    if (info && (info.names.has(original) || info.modules.has(original)
        || info.boundModules?.has(original))) {
      return true
    }
    if (origins) {
      const origin = lookupOrigin(origins, original, '')
      if (origin && originIsExternal(origin, {
        lang, knownNames: ctx.knownNames, classNames: ctx.classNames,
        info, origins, owner: origin.owner,
      })) {
        return true
      }
    }
  }
  return false
}

/**
 * 动态名（receiver/链根）的来源记录查找（v98）：精确作用域 →
 * 闭包父链上溯（v97 口径，防环）。receiver 调用与引用链共用——
 * `agent._call_llm(...)`（agent 是形参、绑定在外层函数 run_task）与
 * spy 模式同口径。全作用域扫描由调用方按各自口径处理。
 * @param {Map<string, object>|undefined} origins - 文件来源表。
 * @param {string} name - receiver/链根名。
 * @param {string} owner - 调用点作用域名。
 * @param {{path:string}} file - 引用所在文件。
 * @param {object} ctx - 解析上下文（scopeChains）。
 * @returns {object|null} 命中的来源记录。
 */
function originRecordForDynamicName(origins, name, owner, file, ctx) {
  if (!origins || !name) return null
  // 精确作用域
  if (owner) {
    const exact = origins.get(`${owner}\u0000${name}`)
    if (exact) return exact
    // 闭包父链上溯（v97 口径）
    const scopes = ctx.scopeChains?.get(file.path)
    if (scopes) {
      const current = scopes.find(s => s.name === owner && (s.kind === 'function' || s.kind === 'method'))
      if (current) {
        const seen = new Set([current])
        let parent = enclosingParent(scopes, current)
        while (parent !== null) {
          if (parent.kind !== 'function' && parent.kind !== 'method') break
          if (seen.has(parent)) break
          seen.add(parent)
          const record = origins.get(`${parent.name}\u0000${name}`)
          if (record) return record
          parent = enclosingParent(scopes, parent)
        }
      }
    }
  }
  return null
}

/**
 * 从 receiver 的来源绑定推断 receiverType（`x = ClassName(...)` 构造结果
 * receiver 的类型即该类）：来源 producer 是仓库类名时返回类名，否则空串。
 * v98 起接入闭包链上溯与全作用域回退（`originRecordForDynamicName` +
 * `fullScopeInference`——receiver 路径此前只有三层作用域查找）。
 * 供 narrowByParent 的 receiverType 路径收窄同名方法候选。
 * @param {{receiver?:string}} site - 调用点。
 * @param {{path:string, lang?:string}} file - 所属文件条目。
 * @param {object} ctx - 解析上下文（receiverOrigins/classPaths/scopeChains）。
 * @returns {string} 推断的类型名（空串=无证据）。
 */
function inferredReceiverType(site, file, ctx) {
  const receiver = typeof site.receiver === 'string' ? site.receiver : ''
  if (!receiver || !ctx.classPaths) return ''
  const owner = typeof site.owner === 'string' ? site.owner : ''
  const origins = ctx.receiverOrigins?.get(file.path)
  if (!origins) return ''
  const inferOne = (record) => {
    if (!record || record.name !== receiver || typeof record.producer !== 'string') return null
    const parsed = parseProducerChain(record.producer)
    if (!parsed) return null
    // v101：`new ClassName(...)` 的 chain（剥 new 后）即类名——构造调用
    // 是有效的类型证据（`x = new Class(...)` 的类型即 Class）
    if (ctx.classPaths.has(parsed.chain)) return parsed.chain
    // v103：工厂函数（`agent = _get_agent()`——producer 是裸函数名）：查
    // 函数体的 `return ClassName(...)` 返回类
    return factoryTypeFor(record.producer, file.path, ctx) || null
  }
  // 精确作用域 + 闭包链（v98——receiver 路径此前只有 receiverOriginFor 的
  // 三层作用域查找，缺闭包链与全作用域回退）
  const record = originRecordForDynamicName(origins, receiver, owner, file, ctx)
  if (record) {
    const inferred = inferOne(record)
    if (inferred) return inferred
    // v104：精确/闭包记录不可解析（如 producer 是未登记的工厂）——不保守
    // 放弃，回退全作用域（其他作用域的记录可能解析出类）
  }
  // 全作用域（v92 口径）
  return fullScopeInference(origins, inferOne, owner)
}

/**
 * 准备收窄用的调用点副本：推断 receiverType（`x = ClassName(...)` 构造
 * 结果 receiver 的类型即该类），有推断时返回带 receiverType 的浅拷贝。
 * @param {{receiver?:string, receiverType?:string}} site - 原始调用点。
 * @param {{path:string}} file - 所属文件条目。
 * @param {object} ctx - 解析上下文（receiverOrigins/classPaths）。
 * @returns {object} 收窄用调用点（可能带推断的 receiverType）。
 */
function siteForNarrowing(site, file, ctx) {
  const inferred = inferredReceiverType(site, file, ctx)
  if (inferred) return { ...site, receiverType: inferred }
  // v94：形参类型注解（`def f(agent: ExecutorAgent)` 的 receiver 收窄）
  const receiver = typeof site.receiver === 'string' ? site.receiver : ''
  if (receiver && typeof site.owner === 'string' && site.owner) {
    const type = ctx.paramTypes?.get(file.path)?.get(site.owner)?.get(receiver)
    if (type && ctx.classPaths?.has(type)) return { ...site, receiverType: type }
  }
  return site
}

/**
 * receiver 形态的两种外部证明合并判定（从 resolveCallSite 裁剪）：
 * ① 赋值来源是索引外生产者（`_TOKEN_RE = re.compile(...)`、
 * `loader = SourceFileLoader(...)`），其方法调用不可能指向本仓库；
 * ② 无类型证据（无导入绑定/赋值来源/本地类/类型标注）的局部变量调用
 * JS 或 Python 内置实例方法（`lines.push()`、`row.get()`），局部容器
 * 的操作不是仓库间调用关系。
 * @param {{name:string, owner?:string, receiver?:string, receiverType?:string,
 *   receiverChain?:string}} site - 调用点。
 * @param {string} receiver - 调用点的 receiver（非空）。
 * @param {{path:string, lang?:string}} file - 所属文件条目。
 * @param {object} ctx - 解析上下文。
 * @returns {boolean} 任一证明命中为 true。
 */
function externalByReceiverEvidence(site, receiver, file, ctx) {
  const fileOrigins = ctx.receiverOrigins.get(file.path)
  const origin = receiverOriginFor(fileOrigins, site)
  if (origin && originIsExternal(origin, {
    lang: file.lang, knownNames: ctx.knownNames, classNames: ctx.classNames,
    info: ctx.externalInfo, origins: fileOrigins, owner: origin.owner,
  })) {
    return true
  }
  return isUntypedReceiverBuiltinCall(site, receiver, file, ctx)
}

/**
 * 文件路径 → 点链变体映射（`src/x/y.py` → `src.x.y` 及各级包后缀），
 * 供动态导入字面量（`import_module("src.x.y")`）的 receiver 归因。
 * @param {object[]} entries - 索引文件条目。
 * @returns {Map<string, string>} 点链 → 文件路径。
 */
function buildModuleDottedMap(entries) {
  /** @type {Map<string, string>} */
  const map = new Map()
  for (const file of Array.isArray(entries) ? entries : []) {
    if (!file || typeof file.path !== 'string' || !file.path.endsWith('.py')) continue
    const parts = file.path.slice(0, -3).split('/')
    for (let i = 1; i <= parts.length; i += 1) {
      const dotted = parts.slice(0, i).join('.')
      if (!map.has(dotted)) map.set(dotted, file.path)
    }
  }
  return map
}

/**
 * 动态导入实例的模块文件解析（v93）：receiver/链根名的来源记录
 * producer 是动态导入字面量的模块点链（`gen = import_module("pkg.mod")`）
 * 时，返回点链映射的仓库文件；否则 null。
 * @param {string} root - receiver/链根名。
 * @param {{path:string}} file - 引用所在文件。
 * @param {object} ctx - 解析上下文（receiverOrigins/moduleDotted）。
 * @returns {string|null} 模块文件路径。
 */
function moduleFileForDynamicRoot(root, file, ctx) {
  if (!root || !ctx.moduleDotted) return null
  const origins = ctx.receiverOrigins?.get(file.path)
  if (!origins) return null
  for (const record of origins.values()) {
    if (record.name !== root || typeof record.producer !== 'string') continue
    if (record.producer.includes('(')) continue
    if (ctx.moduleDotted.has(record.producer)) return ctx.moduleDotted.get(record.producer)
    return null
  }
  return null
}

/**
 * 动态导入字面量 receiver 的模块绑定归因（v93）：
 * `tr = importlib.import_module("src.x.y")` 的 receiver 调用
 * （`tr.fn(...)` / `tr.Class(...)`）按模块文件的顶层定义归因；
 * 点链不命中仓库文件时返回 null（保守）。
 * @param {{name:string, receiver?:string}} site - 调用点。
 * @param {string} receiver - receiver 名。
 * @param {{path:string}} file - 所属文件条目。
 * @param {object} ctx - 解析上下文（moduleDotted/definitions）。
 * @returns {Array<{path:string, name:string, parent?:string}>|null} 模块候选。
 */
function dynamicModuleCandidates(site, receiver, file, ctx) {
  const moduleFile = moduleFileForDynamicRoot(receiver, file, ctx)
  if (!moduleFile) return null
  const members = (ctx.definitions.get(site.name) ?? [])
    .filter(candidate => candidate.path === moduleFile)
  if (members.length > 0) return members
  // 模块文件内的类（`tr.TraceSession(...)`——类符号不在可调用定义表）
  const classFiles = ctx.classPaths?.get(site.name)
  if (classFiles?.has(moduleFile)) return [{ path: moduleFile, name: site.name }]
  return null
}

/**
 * receiver 前置裁决（v93）：外部证明（赋值来源是索引外生产者或无类型
 * 证据的内置实例方法）与动态导入模块归因（`tr = import_module("src.x.y")`
 * 的 receiver 按模块绑定）。
 * @param {{name:string, receiver?:string}} site - 调用点。
 * @param {string} receiver - receiver 名。
 * @param {{path:string, lang?:string}} file - 所属文件条目。
 * @param {object} ctx - 解析上下文。
 * @returns {{external:boolean, dynModule:Array|null}} 前置裁决结果。
 */
function receiverPreVerdict(site, receiver, file, ctx) {
  if (!receiver) return { external: false, dynModule: null }
  if (externalByReceiverEvidence(site, receiver, file, ctx)) {
    return { external: true, dynModule: null }
  }
  // 动态导入字面量 receiver 按模块绑定归因——模块文件的顶层定义即候选
  return { external: false, dynModule: dynamicModuleCandidates(site, receiver, file, ctx) }
}

/**
 * 单个调用点的解析裁决：`'external'`（已证不指向本仓库）、`'ambiguous'`
 * （多候选无法唯一化）、`'unresolved'`（无候选且非已知外部 API）或
 * `{ status: 'call', call }`（已解析的调用边）。
 * @param {object} site - 调用点（name/receiver/line/owner）。
 * @param {object} file - 所属文件条目（path/lang）。
 * @param {object} ctx - 解析上下文。
 * @returns {{status:'call', call:object}|{status:'external'|'ambiguous'|'unresolved'}} 裁决结果。
 */
function resolveCallSite(site, file, ctx) {
  let candidates = [...(ctx.definitions.get(site.name) ?? [])]
  // 导入别名（import { foo as bar }）：本地调用 bar() 的真实候选是 foo
  const receiver = typeof site.receiver === 'string' ? site.receiver : ''
  const chainRoot = receiverChainRoot(site)
  // 匿名 receiver（`'x'.split(...)`）：receiver 是字面量，永远不是仓库
  // 符号绑定——方法名属于该语言的内置实例方法或通用原型方法表时计
  // external，否则计 unresolved；绝不走候选枚举（裸调用可能被同名仓库
  // 函数错误认领成假边）
  if (site.receiverAnonymous) {
    const table = BUILTIN_INSTANCE_TABLES.get(file.lang ?? '')
    if (table?.has(site.name)) return { status: 'external' }
    return isExternalCall(site, file.lang) ? { status: 'external' } : { status: 'unresolved' }
  }
  // 候选枚举前的两类导入/来源外部证明合并裁剪自本函数：bare 调用的
  // 来源链可证外部（`const h = React.createElement`、`const { useState }
  // = React`——避免唯一同名仓库候选建假边），或 receiver/链根命中本文件
  // 的外部导入绑定；无来源或来源不可证时保持原口径
  if (externalByImportOrOriginEvidence(site, receiver, chainRoot, file, ctx)) {
    return { status: 'external' }
  }
  // receiver 前置裁决：外部证明与动态导入模块归因（v93）
  const pre = receiverPreVerdict(site, receiver, file, ctx)
  if (pre.external) return { status: 'external' }
  if (pre.dynModule) candidates = pre.dynModule
  const binding = receiver ? undefined : ctx.fileBindings?.get(site.name)
  // receiver 形态的模块限定证据：`from src.agents import executor as ex`
  // 后的 `ex.ExecutorAgent()`——receiver 经导入绑定唯一解析到仓库文件时，
  // 构造归因可以限定在该文件内；局部变量/外部库别名/多文件 barrel 一律
  // 不给证据，保持未解析（不凭类名猜目标）
  const receiverBinding = receiver && ctx.fileBindings ? ctx.fileBindings.get(receiver) : undefined
  const receiverScope = !receiver
    ? { paths: null }
    : (receiverBinding && receiverBinding.paths.size === 1
      ? { paths: /** @type {Set<string>} */ (receiverBinding.paths) } : null)
  widenCandidatesByBinding(candidates, binding, site, ctx.definitions, ctx, file)
  // bare 调用的纯引用来源归因（`orig = Class.method` 后的 orig(...)）
  applyReferenceOriginCandidates(candidates, site, file, ctx)
  // 构造结果 receiver 的类型推断（`x = ClassName(...)` 后的 x.method(...)）：
  // 来源 producer 是仓库类名时收窄候选到该类的同名方法
  const local = candidates.filter(candidate => candidate.path === file.path)
  // 本地定义优先；但 super.method() 必须跳过本类的同名定义，
  // 从父类链解析，因此该情形直接用全局候选交给 narrowByParent
  const isSuper = site.receiver === 'super'
  let pool = (!isSuper && local.length > 0) ? local : candidates
  pool = narrowCandidatePool(pool, siteForNarrowing(site, file, ctx), ctx)
  let target = pool.length === 1 ? pool[0] : null
  if (!target) {
    const ctor = resolveCtorTarget(candidates, receiverScope, site, binding, ctx.classPaths, file)
    if (ctor?.ambiguous) return { status: 'ambiguous' }
    if (ctor?.target) target = ctor.target
  }
  if (!target) {
    if (candidates.length === 0) {
      return isExternalCall(site, file.lang, ctx.knownNames)
        ? { status: 'external' } : { status: 'unresolved' }
    }
    return { status: 'ambiguous' }
  }
  return {
    status: 'call',
    call: {
      from: file.path,
      fromSymbol: typeof site.owner === 'string' ? site.owner : null,
      line: site.line,
      to: target.path,
      // 导入别名下调用名是本地绑定名，边仍指向定义文件的真实符号名
      toSymbol: target.name ?? site.name,
    },
  }
}

/** 无类型证据 receiver 上的 JS 内置实例方法（Array/Map/Set/String/Object/Promise
 *  的高频成员）：局部集合的操作不是仓库间调用关系，无证据时计 external；
 *  有导入绑定/赋值来源/本地类/类型标注证据的 receiver 不走本表（怕漏真边）。 */
const JS_BUILTIN_INSTANCE_METHODS = new Set([
  // Array
  'push', 'pop', 'shift', 'unshift', 'map', 'filter', 'forEach', 'reduce', 'reduceRight',
  'slice', 'splice', 'concat', 'join', 'indexOf', 'lastIndexOf', 'includes', 'find',
  'findIndex', 'findLast', 'findLastIndex', 'some', 'every', 'flat', 'flatMap', 'sort',
  'reverse', 'fill', 'copyWithin', 'at', 'entries', 'keys', 'values',
  // Map / Set
  'get', 'set', 'has', 'add', 'delete', 'clear',
  // String
  'split', 'replace', 'replaceAll', 'match', 'matchAll', 'trim', 'trimStart', 'trimEnd',
  'padStart', 'padEnd', 'startsWith', 'endsWith', 'toUpperCase', 'toLowerCase',
  'charAt', 'charCodeAt', 'codePointAt', 'normalize', 'repeat', 'substring', 'substr',
  'localeCompare', 'toLocaleLowerCase', 'toLocaleUpperCase',
  // Object / Promise
  'then', 'catch', 'finally', 'hasOwnProperty', 'isPrototypeOf',
  'propertyIsEnumerable',
])

/** 无类型证据 receiver 上的 Python 内置实例方法（dict/list/set/str/bytes/
 *  datetime/re.Match/re.Pattern/pathlib/hashlib 对象的高频成员）：
 *  与 JS 表同口径——局部容器/字符串/路径对象的操作不是仓库间调用关系，
 *  无证据时计 external；self/cls receiver（类内方法调用，由 owner 与继承
 *  链收窄）和有任何类型证据的 receiver 不走本表。 */
const PY_BUILTIN_INSTANCE_METHODS = new Set([
  // dict / list / set
  'get', 'setdefault', 'pop', 'popitem', 'items', 'keys', 'values', 'update',
  'clear', 'copy', 'append', 'extend', 'insert', 'remove', 'count', 'index',
  'reverse', 'sort', 'add', 'discard', 'union', 'intersection', 'difference',
  'issubset', 'issuperset',
  // str / bytes
  'strip', 'lstrip', 'rstrip', 'split', 'rsplit', 'splitlines', 'join', 'find',
  'rfind', 'replace', 'lower', 'upper', 'casefold', 'title', 'capitalize',
  'encode', 'decode', 'startswith', 'endswith', 'isdigit', 'isalpha', 'isalnum',
  'isspace', 'zfill', 'center', 'ljust', 'rjust', 'partition', 'rpartition',
  'removeprefix', 'removesuffix', 'translate',
  // datetime / re.Match / re.Pattern / hashlib
  'strftime', 'strptime', 'timestamp', 'fromisoformat', 'isoformat', 'utcoffset',
  'group', 'groups', 'groupdict', 'span', 'start', 'end', 'expand', 'finditer',
  'findall', 'fullmatch', 'hexdigest', 'digest',
  // pathlib
  'exists', 'is_file', 'is_dir', 'resolve', 'rglob', 'glob', 'iterdir', 'mkdir',
  'rmdir', 'unlink', 'rename', 'as_posix', 'relative_to', 'with_suffix',
  'with_name', 'expanduser', 'is_absolute', 'stat', 'touch', 'stem', 'suffix',
  'parts', 'parents',
])

/**
 * 语言 → 该语言的内置实例方法表。receiver 无任何类型证据时，表内方法名
 * 的调用计 external；不在表中的语言（Go/Rust/Java 等）没有这层快捷判定。
 * @type {Map<string, Set<string>>}
 */
const BUILTIN_INSTANCE_TABLES = new Map([
  ['python', PY_BUILTIN_INSTANCE_METHODS],
  ['javascript', JS_BUILTIN_INSTANCE_METHODS],
  ['typescript', JS_BUILTIN_INSTANCE_METHODS],
  ['jsx', JS_BUILTIN_INSTANCE_METHODS],
  ['tsx', JS_BUILTIN_INSTANCE_METHODS],
  ['mjs', JS_BUILTIN_INSTANCE_METHODS],
  ['cjs', JS_BUILTIN_INSTANCE_METHODS],
])

/** DOM 全局根 receiver：无导入绑定/赋值来源/类证据时按 DOM API 处理
 *  （`document.createElement`、`window.addEventListener`、
 *  `globalThis.document.body.appendChild` 的链根）。 */
const DOM_GLOBAL_RECEIVERS = new Set([
  'document', 'window', 'globalThis', 'self', 'top', 'parent', 'frames',
])

/** DOM 文档/元素方法：receiver 为 DOM 全局根且无类型证据时计 external
 *  （DOM API 不可能指向本仓库）。 */
const DOM_METHODS = new Set([
  'createElement', 'createTextNode', 'createComment', 'createDocumentFragment',
  'getElementById', 'getElementsByClassName', 'getElementsByTagName',
  'getElementsByName', 'querySelector', 'querySelectorAll', 'appendChild',
  'removeChild', 'insertBefore', 'replaceChild', 'setAttribute',
  'removeAttribute', 'getAttribute', 'hasAttribute', 'addEventListener',
  'removeEventListener', 'dispatchEvent', 'cloneNode', 'contains', 'matches',
  'closest', 'focus', 'blur', 'scrollIntoView', 'getBoundingClientRect',
  'requestAnimationFrame', 'cancelAnimationFrame', 'postMessage', 'alert',
  'confirm', 'prompt', 'open', 'close',
])

/**
 * 调用点的 receiver（或其链根）是 DOM 全局对象。
 * @param {{receiver?:string, receiverChain?:string}} site - 调用点。
 * @param {string} receiver - 调用点的末段 receiver。
 * @returns {boolean} DOM 全局根为 true。
 */
function domGlobalReceiverRoot(site, receiver) {
  if (DOM_GLOBAL_RECEIVERS.has(receiver)) return true
  const chainRoot = receiverChainRoot(site)
  return chainRoot ? DOM_GLOBAL_RECEIVERS.has(chainRoot) : false
}

/**
 * 隐式实例 receiver：类内方法调用的自引用，由 owner 归属与继承链收窄处理，
 * 绝不走内置实例方法快捷判定（`this.push()`/`self.get()` 调本类同名方法时
 * 必须保留原裁决）。Python 用 self/cls，JS 家族用 this，super 两种都有。
 * @param {string} receiver - 调用点的 receiver。
 * @param {string} lang - 语言 id。
 * @returns {boolean} 自引用 receiver 为 true。
 */
function isImplicitInstanceReceiver(receiver, lang) {
  if (receiver === 'super') return true
  if (lang === 'python') return receiver === 'self' || receiver === 'cls'
  return receiver === 'this'
}

/**
 * 来源绑定的生产者链是否**可能指向仓库对象**：任一生产者的链根是仓库
 * 符号/类、或链根本身是文件内另一条来源绑定且回溯后可能指向仓库时才算
 * 证据（`queue = new MyQueue()`、`match = pattern.finditer()` 而
 * `pattern = build_pattern()`）。裸本地名（`for doc in docs` 的 docs）
 * 与外部模块对象（React）都不是仓库对象的直接证据——v71 快捷判定的门槛
 * 从"存在来源"收紧为"来源可能指向仓库"，避免循环/解构绑定的存在性把
 * 局部容器操作误判成歧义；回溯深度上限与外部证明（transitiveRootExternal）
 * 对称，防止循环绑定无限递归。
 * @param {{producer?:string, producers?:string[]}} origin - 来源记录。
 * @param {object} ctx - 判定上下文（knownNames/classNames/origins/owner）。
 * @param {number} depth - 当前回溯深度。
 * @returns {boolean} 可能指向仓库为 true。
 */
function originPotentiallyRepo(origin, ctx, depth = 0) {
  const producers = Array.isArray(origin.producers) && origin.producers.length > 0
    ? origin.producers : [origin.producer]
  return producers.some(producer => {
    const parsed = parseProducerChain(producer)
    if (!parsed) return false
    if (isRepoLocalRoot(parsed.root, ctx)) return true
    if (depth < MAX_ORIGIN_DEPTH && ctx.origins) {
      const nested = lookupOrigin(ctx.origins, parsed.root,
        typeof ctx.owner === 'string' ? ctx.owner : '')
      if (nested) {
        return originPotentiallyRepo(nested, { ...ctx, owner: nested.owner }, depth + 1)
      }
    }
    return false
  })
}

/**
 * 判定"无类型证据 receiver + 内置实例方法名"的调用：receiver 没有导入
 * 绑定、赋值来源（生产者）、本地类声明或类型标注证据、也不是 self/this/
 * cls/super 自引用时，方法名在该语言的
 * 内置实例方法表中即视为内置方法调用
 * （external）。任一类型证据存在则返回 false，保持原裁决口径（生产者可能
 * 指向仓库内类的构造，不猜）。注意 receiverType 只在指向**仓库内类**时
 * 算证据：`seen = new Map()` 推断出的 `Map` 是内置类型，局部 Map 的
 * `.set()` 仍走快捷判定，否则唯一同名候选会建假边；来源绑定同理——只有
 * 生产者链根（含沿文件来源表回溯）可能指向仓库符号/类时才构成证据。
 * JS 家族另加一支同口径判定：receiver（或链根）是 DOM 全局对象
 * （`document`/`window`/`globalThis`…）且方法名在 DOM_METHODS 表中——
 * DOM API 不可能指向本仓库，此前 `document.createElement(...)` 会被
 * 同名仓库候选（如桩 React 的 createElement）错误认领成假边。
 * @param {{name:string, owner?:string, receiver?:string, receiverType?:string,
 *   receiverChain?:string}} site - 调用点。
 * @param {string} receiver - 调用点的 receiver（非空）。
 * @param {{path:string, lang?:string}} file - 所属文件条目。
 * @param {object} ctx - 解析上下文（fileBindings/receiverOrigins/classPaths）。
 * @returns {boolean} 判为内置方法调用为 true。
 */
function isUntypedReceiverBuiltinCall(site, receiver, file, ctx) {
  const lang = file.lang ?? ''
  const table = BUILTIN_INSTANCE_TABLES.get(lang)
  const domHit = lang === 'javascript' && DOM_METHODS.has(site.name)
    && domGlobalReceiverRoot(site, receiver)
  if (!(table?.has(site.name) || domHit)) return false
  if (isImplicitInstanceReceiver(receiver, lang)) return false
  if (typeof site.receiverType === 'string' && site.receiverType
      && ctx.classPaths.has(site.receiverType)) return false
  if (ctx.fileBindings?.get(receiver)) return false
  const fileOrigins = ctx.receiverOrigins.get(file.path)
  const origin = receiverOriginFor(fileOrigins, site)
  if (origin && originPotentiallyRepo(origin, {
    knownNames: ctx.knownNames, classNames: ctx.classNames,
    origins: fileOrigins, owner: origin.owner,
  })) return false
  if (ctx.classPaths.has(receiver)) return false
  return true
}

/**
 * 调用边按 from/line/to 排序（比较器闭包上移后不再计入主函数复杂度）。
 * @param {object[]} calls - 调用边数组（引用传递，原地排序）。
 * @returns {void}
 */
function sortCallEdges(calls) {
  calls.sort((a, b) => (a.from === b.from ? 0 : a.from < b.from ? -1 : 1)
    || (a.line ?? 0) - (b.line ?? 0)
    || (a.to === b.to ? 0 : a.to < b.to ? -1 : 1))
}

/**
 * 把调用点解析到仓库内唯一定义，产出调用边。
 * 函数/方法调用解析到定义符号；没有任何函数/方法候选的裸类名调用解析到
 * 唯一类符号（构造边，toSymbol 为类名，语义是实例化该类）。
 * @param {object[]} files - 索引文件条目（含 path/symbols/callSites）。
 * @param {Array<object>} [edges] - 文件级依赖边，用于导入绑定感知的候选收窄。
 * @param {Array<object>|null} [diagnostics] - 可选的未解析明细收集器（诊断脚本用）；
 *   传入数组时每发现一个 unresolved 调用点追加 `{path,line,name,receiver,lang}`。
 *   索引与影响面不传，运行时无额外开销。
 * @param {Array<object>|null} [ambiguousDiagnostics] - 可选的歧义明细收集器
 *   （诊断脚本用）；元素结构与 diagnostics 相同，索引路径不传则零开销。
 * @param {string[]|null} [externalNpmSpecifiers] - package.json 声明的外部
 *   npm 包名（workspace/file/link 已排除），供外部导入证明把 JS/TS 的
 *   bare specifier 判为索引外；索引路径之外调用缺省为空集。
 * @param {{maxEdges?:number}} [opts] - 覆盖全库边上限（诊断/测试注入用；
 *   正整数才生效，缺省取 MAX_CALL_EDGES_TOTAL）。
 * @returns {{calls: object[], truncated: boolean, edgesDropped: number,
 *   ambiguous: number, unresolved: number, external: number}}
 *   calls 边按 from/line/to 排序；ambiguous/unresolved/external 计数供诚实披露，
 *   external 是已知不会指向本仓库的 API 调用（不是召回缺口）；触顶后继续
 *   裁决其余站点，edgesDropped 披露上限外另弃的边数（其余三类计数完整）。
 */
export function buildCallEdges(files, edges, diagnostics = null, ambiguousDiagnostics = null, externalNpmSpecifiers = null, opts = {}) {
  const entries = Array.isArray(files) ? files : []
  const maxEdges = Number.isInteger(opts?.maxEdges) && opts.maxEdges > 0
    ? opts.maxEdges : MAX_CALL_EDGES_TOTAL
  const { definitions, knownNames } = buildCallDefinitions(entries)
  // 轻量继承图 + 类名/类路径表：继承收窄、构造归因与导入收窄共用
  const { inheritance, classNames, classPaths } = buildInheritanceTables(entries)
  const importBindings = buildImportBindings(edges, entries)
  // 导入来源证明：索引自己解析不出边的非相对导入，其绑定名属于索引外
  const externalImports = buildExternalImports(entries, edges, externalNpmSpecifiers)
  // 赋值来源表：文件 → (作用域名\0变量名) → 生产者链，供 receiver 外部证明查询
  const receiverOrigins = buildReceiverOriginsTable(entries)
  // 形参类型表（v94）：文件 → (作用域名 → (形参名 → 类型名))
  const paramTypes = new Map()
  // 作用域链（v97）：闭包父链追踪（file → scopes）
  const scopeChains = new Map()
  // 工厂返回类型表（v103/v105）：文件 → (工厂名 → 返回类名)
  const factoryTypes = new Map()
  for (const file of entries) {
    if (!file || typeof file.path !== 'string') continue
    if (file.paramTypes) paramTypes.set(file.path, file.paramTypes)
    if (file.scopes) scopeChains.set(file.path, file.scopes)
    if (file.factoryReturns) factoryTypes.set(file.path, file.factoryReturns)
  }
  // 全局工厂表（v105）：producer 名 → 跨文件合并的返回类集合
  const factoryTypesByName = buildFactoryTypesByName(factoryTypes)
  // 文件路径 → 语言（跨文件再导出外部证明按定义文件的语言取外部表）
  const fileLangByPath = new Map(entries.map(f => [f?.path, f?.lang ?? '']))
  const calls = []
  let ambiguous = 0
  let unresolved = 0
  let external = 0
  let truncated = false
  let edgesDropped = 0
  for (const file of entries) {
    if (!file || typeof file.path !== 'string') continue
    const ctx = {
      definitions, knownNames, classNames, classPaths, inheritance,
      importBindings, fileBindings: importBindings.get(file.path),
      externalInfo: externalImports.get(file.path), receiverOrigins,
      externalImports, fileLangByPath,
      moduleDotted: buildModuleDottedMap(entries),
      paramTypes,
      scopeChains,
      factoryTypes,
      factoryTypesByName,
    }
    for (const site of file.callSites ?? []) {
      const resolved = resolveCallSite(site, file, ctx)
      if (resolved.status === 'call') {
        if (calls.length < maxEdges) calls.push(resolved.call)
        else { truncated = true; edgesDropped += 1 }
      } else if (resolved.status === 'external') external += 1
      else if (resolved.status === 'ambiguous') {
        ambiguous += 1
        recordUnresolved(ambiguousDiagnostics, file, site)
      }
      else {
        unresolved += 1
        recordUnresolved(diagnostics, file, site)
      }
    }
  }
  sortCallEdges(calls)
  return { calls, truncated, edgesDropped, ambiguous, unresolved, external }
}

/**
 * 查"谁调用了 path#symbol"（调用方视角的入边）。
 * @param {object[]} calls - 索引的 calls 数组。
 * @param {string} path - 定义所在文件。
 * @param {string} symbol - 函数/方法名。
 * @returns {Array<{path:string, symbol:string, line:number}>} 有界调用方（空串=模块顶层）。
 */
export function callersFor(calls, path, symbol) {
  const byLine = new Map()
  for (const edge of Array.isArray(calls) ? calls : []) {
    if (edge?.to !== path || edge.toSymbol !== symbol || typeof edge.from !== 'string') continue
    const key = `${edge.from}\0${edge.fromSymbol ?? ''}\0${edge.line ?? 0}`
    if (!byLine.has(key)) {
      byLine.set(key, {
        path: edge.from,
        // 空串表示模块顶层调用（避免 schema 引入 nullable 联合类型）
        symbol: typeof edge.fromSymbol === 'string' ? edge.fromSymbol : '',
        line: Number.isInteger(edge.line) ? edge.line : 0,
      })
    }
  }
  return [...byLine.values()]
    .sort((a, b) => (a.path === b.path ? 0 : a.path < b.path ? -1 : 1) || a.line - b.line)
    .slice(0, MAX_CALL_EDGES_PER_QUERY)
}

/**
 * 查"path#symbol 调用了谁"（调用方视角的出边）。
 * @param {object[]} calls - 索引的 calls 数组。
 * @param {string} path - 定义所在文件。
 * @param {string} symbol - 函数/方法名；null/undefined 表示模块顶层调用。
 * @returns {Array<{path:string, symbol:string, line:number}>} 有界被调方。
 */
export function calleesFor(calls, path, symbol) {
  const byLine = new Map()
  for (const edge of Array.isArray(calls) ? calls : []) {
    if (edge?.from !== path || (edge.fromSymbol ?? null) !== (symbol ?? null)
      || typeof edge.to !== 'string' || typeof edge.toSymbol !== 'string') continue
    const key = `${edge.to}\0${edge.toSymbol}\0${edge.line ?? 0}`
    if (!byLine.has(key)) {
      byLine.set(key, { path: edge.to, symbol: edge.toSymbol, line: Number.isInteger(edge.line) ? edge.line : 0 })
    }
  }
  return [...byLine.values()]
    .sort((a, b) => (a.path === b.path ? 0 : a.path < b.path ? -1 : 1) || a.line - b.line)
    .slice(0, MAX_CALL_EDGES_PER_QUERY)
}

/**
 * 为一批符号查询结果附加调用图（供 repowiki-cards 消费）。
 * 函数/方法展开调用边；类符号展开构造边（calledBy 即实例化点）。
 * @param {object[]} calls - 索引的 calls 数组。
 * @param {Array<{path:string, symbols:object[]}>} matches - 符号查询命中。
 * @param {number} [symbolLimit] - 展开的匹配文件上限（默认 MAX_QUERY_SYMBOLS）。
 * @returns {{callGraph: object[], skipped: number, truncated: boolean}}
 */
export function collectCallGraph(calls, matches, symbolLimit = MAX_QUERY_SYMBOLS) {
  const entries = []
  const list = Array.isArray(matches) ? matches : []
  const limit = Number.isInteger(symbolLimit) && symbolLimit > 0 ? symbolLimit : MAX_QUERY_SYMBOLS
  let skipped = 0
  let truncated = false
  for (const match of list.slice(0, limit)) {
    for (const sym of Array.isArray(match.symbols) ? match.symbols : []) {
      if (!EXPANDABLE_KINDS.has(sym?.kind)) continue
      const calledBy = callersFor(calls, match.path, sym.name)
      const callees = calleesFor(calls, match.path, sym.name)
      if (calledBy.length >= MAX_CALL_EDGES_PER_QUERY || callees.length >= MAX_CALL_EDGES_PER_QUERY) {
        truncated = true
      }
      entries.push({
        path: match.path,
        symbol: sym.name,
        calledBy,
        calls: callees,
      })
    }
  }
  if (list.length > limit) {
    skipped = list.slice(limit).reduce((sum, match) => sum + (Array.isArray(match.symbols) ? match.symbols.length : 0), 0)
  }
  return { callGraph: entries, skipped, truncated }
}
