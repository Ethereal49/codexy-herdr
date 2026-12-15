"""Local Codex automation files. Also used to validate edits on Python 3.9."""
import hashlib
import re


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


class Toml:
    """The TOML these files can hold, with TOML's rules for what a string may contain: the app drops a
    file its parser rejects, so this has to reject it too. Python only has a parser from 3.11, and the
    python3 Herdr finds can be older. Anything else, such as a table header, is an error, not a guess."""

    ESCAPES = {"b": "\b", "t": "\t", "n": "\n", "f": "\f", "r": "\r", '"': '"', "\\": "\\"}

    def __init__(self, text):
        self.s, self.i = text.replace("\r\n", "\n"), 0

    def fail(self, why):
        raise ValueError(f"{why} at offset {self.i}")

    def at(self, text):
        return self.s.startswith(text, self.i)

    def more(self):
        return self.i < len(self.s)

    def blank(self, lines=False):
        while self.more():
            c = self.s[self.i]
            if c in " \t" or (lines and c == "\n"):
                self.i += 1
            elif c == "#":
                while self.more() and self.s[self.i] != "\n":
                    self.i += 1
            else:
                break

    def legal(self, c, lines=False):
        if (ord(c) < 32 and c != "\t" and not (lines and c == "\n")) or ord(c) == 127:
            self.fail("a control character in a string")

    def escape(self):
        c = self.s[self.i + 1:self.i + 2]
        if c in self.ESCAPES and c:
            self.i += 2
            return self.ESCAPES[c]
        size = {"u": 4, "U": 8}.get(c)
        digits = self.s[self.i + 2:self.i + 2 + size] if size else ""
        if not size or not re.fullmatch(r"[0-9A-Fa-f]+", digits) or len(digits) != size:
            self.fail("a bad escape")
        code = int(digits, 16)
        if code > 0x10FFFF or 0xD800 <= code <= 0xDFFF:
            self.fail("a bad escape")
        self.i += 2 + size
        return chr(code)

    def basic(self):
        self.i += 1
        out = []
        while True:
            if not self.more():
                self.fail("an unclosed string")
            c = self.s[self.i]
            if c == '"':
                self.i += 1
                return "".join(out)
            if c == "\\":
                out.append(self.escape())
                continue
            self.legal(c)
            out.append(c)
            self.i += 1

    def long(self, quote):
        self.i += 3
        if self.at("\n"):
            self.i += 1
        out = []
        while True:
            if not self.more():
                self.fail("an unclosed string")
            if self.at(quote * 3):
                self.i += 3
                for _ in range(2):
                    if self.at(quote):
                        out.append(quote)
                        self.i += 1
                return "".join(out)
            c = self.s[self.i]
            if quote == '"' and c == "\\":
                gap = re.compile(r"\\[ \t]*\n\s*").match(self.s, self.i)
                if gap:
                    self.i = gap.end()
                else:
                    out.append(self.escape())
                continue
            self.legal(c, lines=True)
            out.append(c)
            self.i += 1

    def literal(self):
        self.i += 1
        start = self.i
        while self.more() and self.s[self.i] != "'":
            self.legal(self.s[self.i])
            self.i += 1
        if not self.more():
            self.fail("an unclosed string")
        self.i += 1
        return self.s[start:self.i - 1]

    def string(self):
        if self.at('"""'):
            return self.long('"')
        if self.at("'''"):
            return self.long("'")
        return self.basic() if self.at('"') else self.literal()

    def key(self):
        if self.at('"') or self.at("'"):
            return self.basic() if self.at('"') else self.literal()
        found = re.compile(r"[A-Za-z0-9_-]+").match(self.s, self.i)
        if not found:
            self.fail("expected a key")
        self.i = found.end()
        return found.group()

    def pair(self, into):
        key = self.key()
        self.blank()
        if not self.at("="):
            self.fail("expected =")
        self.i += 1
        self.blank()
        if key in into:
            self.fail(f"{key} given twice")
        into[key] = self.value()

    def array(self):
        self.i += 1
        out = []
        while True:
            self.blank(lines=True)
            if self.at("]"):
                self.i += 1
                return out
            out.append(self.value())
            self.blank(lines=True)
            if self.at(","):
                self.i += 1
            elif not self.at("]"):
                self.fail("expected , or ]")

    def table(self):
        self.i += 1
        out = {}
        self.blank()
        if self.at("}"):
            self.i += 1
            return out
        while True:
            self.pair(out)
            self.blank()
            if self.at("}"):
                self.i += 1
                return out
            if not self.at(","):
                self.fail("expected , or }")
            self.i += 1
            self.blank()

    def value(self):
        if self.at('"') or self.at("'"):
            return self.string()
        if self.at("["):
            return self.array()
        if self.at("{"):
            return self.table()
        word = re.compile(r"[^ \t\n,\]}#]*").match(self.s, self.i)
        self.i = word.end()
        if word.group() in ("true", "false"):
            return word.group() == "true"
        if re.fullmatch(r"[+-]?(0|[1-9](_?[0-9])*)", word.group()):
            return int(word.group().replace("_", ""))
        self.fail("an unsupported value")

    def document(self):
        out = {}
        while True:
            self.blank(lines=True)
            if not self.more():
                return out
            if self.at("["):
                self.fail("a table, which these files don't use")
            self.pair(out)
            self.blank()
            if self.more() and not self.at("\n"):
                self.fail("expected a new line")


def strict_toml(text):
    return Toml(text).document()


def heal(text):
    """Escapes what TOML forbids raw inside a one-line string: the mistake a hand-edited file makes."""
    out, inside, escaped = [], False, False
    for c in text:
        if inside:
            if escaped:
                escaped = False
            elif c == "\\":
                escaped = True
            elif c == '"':
                inside = False
            elif c in "\n\r\t":
                out.append({"\n": "\\n", "\r": "\\r", "\t": "\\t"}[c])
                continue
        elif c == '"':
            inside = True
        out.append(c)
    return "".join(out)


def parse_toml(text):
    """(its settings, whether the file itself is invalid). The app drops a task whose file is invalid."""
    try:
        return strict_toml(text), False
    except ValueError:
        pass
    try:
        return strict_toml(heal(text)), True
    except ValueError:
        return None, True
