/**
 * 日志模块
 * 提供统一的日志输出接口，支持不同日志级别
 */

const LogLevel = {
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3
};

class Logger {
  constructor(module = 'App') {
    this.module = module;
    this.level = LogLevel.INFO;
  }

  setLevel(level) {
    if (typeof level === 'string') {
      level = LogLevel[level.toUpperCase()];
    }
    this.level = level;
  }

  _format(level, message, data = null) {
    const timestamp = new Date().toISOString();
    const prefix = `[${timestamp}] [${level}] [${this.module}]`;
    return { prefix, message, data };
  }

  _log(level, levelName, message, data) {
    if (level < this.level) return;

    const { prefix, message: msg, data: dat } = this._format(levelName, message, data);

    switch (level) {
      case LogLevel.DEBUG:
        console.debug(prefix, msg, dat !== null ? dat : '');
        break;
      case LogLevel.INFO:
        console.log(prefix, msg, dat !== null ? dat : '');
        break;
      case LogLevel.WARN:
        console.warn(prefix, msg, dat !== null ? dat : '');
        break;
      case LogLevel.ERROR:
        console.error(prefix, msg, dat !== null ? dat : '');
        break;
    }
  }

  debug(message, data) {
    this._log(LogLevel.DEBUG, 'DEBUG', message, data);
  }

  info(message, data) {
    this._log(LogLevel.INFO, 'INFO', message, data);
  }

  warn(message, data) {
    this._log(LogLevel.WARN, 'WARN', message, data);
  }

  error(message, data) {
    this._log(LogLevel.ERROR, 'ERROR', message, data);
  }
}

// 创建默认日志实例
const defaultLogger = new Logger();

// 创建模块化日志工厂
function createLogger(module) {
  return new Logger(module);
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { Logger, LogLevel, createLogger, defaultLogger };
} else {
  window.Logger = Logger;
  window.LogLevel = LogLevel;
  window.createLogger = createLogger;
  window.defaultLogger = defaultLogger;
}
