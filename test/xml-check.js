// Dependency-free XML well-formedness scanner for the SVGs this project emits.
// It checks document structure, lexical quoting, references, comments, CDATA,
// processing instructions, XML character ranges and element nesting in one pass.

const XML_SPACE = new Set([' ', '\t', '\r', '\n']);
const PREDEFINED_ENTITIES = new Set(['amp', 'lt', 'gt', 'apos', 'quot']);

function isXmlChar(cp) {
  return cp === 0x9 || cp === 0xa || cp === 0xd
    || (cp >= 0x20 && cp <= 0xd7ff)
    || (cp >= 0xe000 && cp <= 0xfffd)
    || (cp >= 0x10000 && cp <= 0x10ffff);
}

function isNameStart(cp) {
  return cp === 0x3a || cp === 0x5f
    || (cp >= 0x41 && cp <= 0x5a)
    || (cp >= 0x61 && cp <= 0x7a)
    || (cp >= 0xc0 && cp <= 0xd6)
    || (cp >= 0xd8 && cp <= 0xf6)
    || (cp >= 0xf8 && cp <= 0x2ff)
    || (cp >= 0x370 && cp <= 0x37d)
    || (cp >= 0x37f && cp <= 0x1fff)
    || (cp >= 0x200c && cp <= 0x200d)
    || (cp >= 0x2070 && cp <= 0x218f)
    || (cp >= 0x2c00 && cp <= 0x2fef)
    || (cp >= 0x3001 && cp <= 0xd7ff)
    || (cp >= 0xf900 && cp <= 0xfdcf)
    || (cp >= 0xfdf0 && cp <= 0xfffd)
    || (cp >= 0x10000 && cp <= 0xeffff);
}

function isNameChar(cp) {
  return isNameStart(cp)
    || cp === 0x2d || cp === 0x2e || cp === 0xb7
    || (cp >= 0x30 && cp <= 0x39)
    || (cp >= 0x300 && cp <= 0x36f)
    || cp === 0x203f || cp === 0x2040;
}

function syntaxError(input, at, message) {
  let line = 1;
  let column = 1;
  for (let i = 0; i < at; i++) {
    if (input[i] === '\n') {
      line++;
      column = 1;
    } else {
      column++;
    }
  }
  return new SyntaxError(`Malformed XML at line ${line}, column ${column}: ${message}`);
}

function rejectForbiddenChars(input) {
  for (let i = 0; i < input.length; i++) {
    const cp = input.codePointAt(i);
    if (!isXmlChar(cp)) throw syntaxError(input, i, 'forbidden XML character');
    if (cp > 0xffff) i++;
  }
}

class XmlScanner {
  constructor(input) {
    this.input = input;
    this.pos = 0;
    this.stack = [];
    this.root = null;
    this.rootAttributes = {};
    this.hasDeclaration = false;
  }

  fail(message, at = this.pos) {
    throw syntaxError(this.input, at, message);
  }

  starts(text) {
    return this.input.startsWith(text, this.pos);
  }

  skipWhitespace() {
    const start = this.pos;
    while (this.pos < this.input.length && XML_SPACE.has(this.input[this.pos])) this.pos++;
    return this.pos > start;
  }

  readName() {
    if (this.pos >= this.input.length) this.fail('expected a name at end of input');
    const start = this.pos;
    const first = this.input.codePointAt(this.pos);
    if (!isNameStart(first)) this.fail('expected an XML name');
    this.pos += first > 0xffff ? 2 : 1;
    while (this.pos < this.input.length) {
      const cp = this.input.codePointAt(this.pos);
      if (!isNameChar(cp)) break;
      this.pos += cp > 0xffff ? 2 : 1;
    }
    return this.input.slice(start, this.pos);
  }

  readReference() {
    const start = this.pos;
    this.pos++;
    if (this.input[this.pos] === '#') {
      this.pos++;
      let base = 10;
      if (this.input[this.pos] === 'x' || this.input[this.pos] === 'X') {
        base = 16;
        this.pos++;
      }
      const digits = this.pos;
      const pattern = base === 16 ? /[0-9a-fA-F]/ : /[0-9]/;
      while (this.pos < this.input.length && pattern.test(this.input[this.pos])) this.pos++;
      if (this.pos === digits) this.fail('empty numeric character reference', start);
      if (this.input[this.pos] !== ';') this.fail('unterminated numeric character reference', start);
      const value = parseInt(this.input.slice(digits, this.pos), base);
      this.pos++;
      if (!Number.isSafeInteger(value) || !isXmlChar(value)) {
        this.fail('numeric reference to a forbidden XML character', start);
      }
      return;
    }

    const nameStart = this.pos;
    while (this.pos < this.input.length && /[A-Za-z]/.test(this.input[this.pos])) this.pos++;
    if (this.input[this.pos] !== ';') this.fail('unterminated entity reference', start);
    const name = this.input.slice(nameStart, this.pos);
    if (!PREDEFINED_ENTITIES.has(name)) this.fail(`unknown XML entity reference &${name};`, start);
    this.pos++;
  }

  readAttributeValue() {
    const quote = this.input[this.pos];
    if (quote !== '"' && quote !== "'") this.fail('attribute values must be quoted');
    this.pos++;
    const start = this.pos;
    while (this.pos < this.input.length && this.input[this.pos] !== quote) {
      if (this.input[this.pos] === '<') this.fail('unescaped < in an attribute value');
      if (this.input[this.pos] === '&') {
        this.readReference();
      } else {
        this.pos++;
      }
    }
    if (this.pos >= this.input.length) this.fail('unterminated quoted attribute value');
    const value = this.input.slice(start, this.pos);
    this.pos++;
    return value;
  }

  parseXmlDeclaration() {
    const start = this.pos;
    const end = this.input.indexOf('?>', this.pos + 5);
    if (end === -1) this.fail('unterminated XML declaration', start);
    const body = this.input.slice(this.pos + 5, end);
    const declaration = /^[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*("1\.[0-9]+"|'1\.[0-9]+')(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*("[A-Za-z][A-Za-z0-9._-]*"|'[A-Za-z][A-Za-z0-9._-]*'))?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*("(?:yes|no)"|'(?:yes|no)'))?[ \t\r\n]*$/;
    if (!declaration.test(body)) this.fail('malformed XML declaration', start);
    this.hasDeclaration = true;
    this.pos = end + 2;
  }

  parseComment() {
    const start = this.pos;
    const end = this.input.indexOf('-->', this.pos + 4);
    if (end === -1) this.fail('unterminated comment', start);
    const body = this.input.slice(this.pos + 4, end);
    if (body.includes('--') || body.endsWith('-')) this.fail('malformed comment', start);
    this.pos = end + 3;
  }

  parseCdata() {
    const start = this.pos;
    if (this.stack.length === 0) this.fail('CDATA outside the root element', start);
    const end = this.input.indexOf(']]>', this.pos + 9);
    if (end === -1) this.fail('unterminated CDATA section', start);
    this.pos = end + 3;
  }

  parseProcessingInstruction() {
    const start = this.pos;
    this.pos += 2;
    const target = this.readName();
    if (target.toLowerCase() === 'xml') this.fail('XML declaration is only allowed at the document start', start);
    if (this.pos >= this.input.length) this.fail('unterminated processing instruction', start);
    if (!this.starts('?>')) {
      if (!XML_SPACE.has(this.input[this.pos])) this.fail('processing instruction target must be followed by whitespace', start);
      const end = this.input.indexOf('?>', this.pos);
      if (end === -1) this.fail('unterminated processing instruction', start);
      this.pos = end + 2;
      return;
    }
    this.pos += 2;
  }

  parseStartTag() {
    const start = this.pos;
    this.pos++;
    const name = this.readName();
    const attributes = {};
    let selfClosing = false;

    for (;;) {
      const hadWhitespace = this.skipWhitespace();
      if (this.starts('/>')) {
        this.pos += 2;
        selfClosing = true;
        break;
      }
      if (this.starts('>')) {
        this.pos++;
        break;
      }
      if (this.pos >= this.input.length) this.fail(`unclosed start tag <${name}>`, start);
      if (!hadWhitespace) this.fail(`expected whitespace before an attribute in <${name}>`, this.pos);
      const attribute = this.readName();
      if (Object.hasOwn(attributes, attribute)) this.fail(`duplicate attribute ${attribute}`, this.pos);
      this.skipWhitespace();
      if (this.input[this.pos] !== '=') this.fail(`expected = after attribute ${attribute}`, this.pos);
      this.pos++;
      this.skipWhitespace();
      attributes[attribute] = this.readAttributeValue();
    }

    if (this.stack.length === 0) {
      if (this.root !== null) this.fail('multiple root elements', start);
      this.root = name;
      this.rootAttributes = attributes;
    }
    if (!selfClosing) this.stack.push(name);
  }

  parseEndTag() {
    const start = this.pos;
    this.pos += 2;
    const name = this.readName();
    this.skipWhitespace();
    if (this.input[this.pos] !== '>') this.fail(`malformed closing tag </${name}>`, start);
    this.pos++;
    if (this.stack.length === 0) this.fail(`unexpected closing tag </${name}>`, start);
    const open = this.stack.pop();
    if (open !== name) this.fail(`closing tag </${name}> does not match <${open}>`, start);
  }

  parseText() {
    const start = this.pos;
    while (this.pos < this.input.length && this.input[this.pos] !== '<') {
      if (this.starts(']]>')) this.fail('unescaped CDATA terminator in character data', this.pos);
      if (this.input[this.pos] === '&') {
        this.readReference();
      } else {
        this.pos++;
      }
    }
    const text = this.input.slice(start, this.pos);
    if (this.stack.length === 0 && !/^[ \t\r\n]*$/.test(text)) {
      this.fail('character data outside the root element', start);
    }
  }

  parse() {
    if (this.input.charCodeAt(0) === 0xfeff) this.pos = 1;
    if (this.starts('<?xml') && XML_SPACE.has(this.input[this.pos + 5])) this.parseXmlDeclaration();

    while (this.pos < this.input.length) {
      if (this.starts('<!--')) {
        this.parseComment();
      } else if (this.starts('<![CDATA[')) {
        this.parseCdata();
      } else if (this.starts('</')) {
        this.parseEndTag();
      } else if (this.starts('<?')) {
        this.parseProcessingInstruction();
      } else if (this.starts('<!')) {
        this.fail('document type declarations are outside the checked SVG subset');
      } else if (this.input[this.pos] === '<') {
        this.parseStartTag();
      } else {
        this.parseText();
      }
    }

    if (this.stack.length !== 0) this.fail(`unclosed element <${this.stack[this.stack.length - 1]}>`);
    if (this.root === null) this.fail('missing root element');
    return {
      root: this.root,
      rootAttributes: this.rootAttributes,
      hasDeclaration: this.hasDeclaration,
    };
  }
}

export function parseXmlDocument(xml, { requireDeclaration = false, rootElement = null } = {}) {
  if (typeof xml !== 'string') throw new TypeError('XML input must be a string');
  rejectForbiddenChars(xml);
  const result = new XmlScanner(xml).parse();
  if (requireDeclaration && !result.hasDeclaration) throw syntaxError(xml, 0, 'missing XML declaration');
  if (rootElement !== null && result.root !== rootElement) {
    throw syntaxError(xml, 0, `expected root element <${rootElement}>`);
  }
  return result;
}

export function assertSvgXmlWellFormed(xml) {
  const result = parseXmlDocument(xml, { requireDeclaration: true, rootElement: 'svg' });
  if (result.rootAttributes.xmlns !== 'http://www.w3.org/2000/svg') {
    throw syntaxError(xml, 0, 'SVG root is missing the SVG namespace');
  }
  return result;
}
