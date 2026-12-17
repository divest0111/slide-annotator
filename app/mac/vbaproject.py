"""Build a macro-enabled PowerPoint file (.ppam add-in or .pptm) from plain VBA source.

PowerPoint for Mac has no COM and no scripting command that adds a VBA module, so the
vbaProject.bin is written directly from the MS-OVBA and MS-CFB specifications:

- the module source is stored compressed (MS-OVBA 2.4.1) with no compiled p-code;
- _VBA_PROJECT has version 0xFFFF, which tells Office to ignore the (absent) p-code
  and compile the source when the project is loaded.
"""
import io
import struct
import uuid
import zipfile
from pathlib import Path

# ---------------------------------------------------------------------------
# MS-OVBA 2.4.1 compression


def _copy_token_help(difference):
    bit_count = max((difference - 1).bit_length(), 4)
    length_mask = 0xFFFF >> bit_count
    maximum_length = length_mask + 3
    return bit_count, maximum_length


def _compress_chunk(chunk):
    out = bytearray()
    pos = 0
    n = len(chunk)
    index = {}                     # 3-byte prefix -> positions seen so far

    def remember(upto):
        nonlocal seen
        while seen < upto:
            if seen + 3 <= n:
                index.setdefault(bytes(chunk[seen:seen + 3]), []).append(seen)
            seen += 1

    seen = 0
    while pos < n:
        flag_at = len(out)
        out.append(0)
        flags = 0
        for bit in range(8):
            if pos >= n:
                break
            best_len, best_off = 0, 0
            if pos and pos + 3 <= n:
                bit_count, max_len = _copy_token_help(pos)
                limit = min(max_len, n - pos)
                for cand in reversed(index.get(bytes(chunk[pos:pos + 3]), ())):
                    length = 3
                    while length < limit and chunk[cand + length] == chunk[pos + length]:
                        length += 1
                    if length > best_len:
                        best_len, best_off = length, pos - cand
                        if length == limit:
                            break
            if best_len >= 3:
                token = ((best_off - 1) << (16 - bit_count)) | (best_len - 3)
                out += struct.pack("<H", token)
                flags |= 1 << bit
                pos += best_len
            else:
                out.append(chunk[pos])
                pos += 1
            remember(pos)
        out[flag_at] = flags
    if len(out) > 4096:
        if n != 4096:
            raise ValueError("chunk does not compress and is not a full chunk")
        header = 0x0FFF | (0b011 << 12)           # raw chunk of exactly 4096 bytes
        return struct.pack("<H", header) + bytes(chunk)
    header = (len(out) + 2 - 3) | (0b011 << 12) | (1 << 15)
    return struct.pack("<H", header) + bytes(out)


def compress(data):
    out = bytearray([0x01])
    for i in range(0, len(data), 4096):
        out += _compress_chunk(data[i:i + 4096])
    return bytes(out)


# ---------------------------------------------------------------------------
# VBA project streams (MS-OVBA 2.3)

CODEPAGE = 1252


def _rec(rec_id, payload):
    return struct.pack("<HI", rec_id, len(payload)) + payload


def _dir_stream(project_name, modules):
    enc = lambda s: s.encode("cp1252")
    u16 = lambda s: s.encode("utf-16-le")
    d = bytearray()
    d += _rec(0x0001, struct.pack("<I", 3))                 # SYSKIND
    d += _rec(0x0002, struct.pack("<I", 0x0409))            # LCID
    d += _rec(0x0014, struct.pack("<I", 0x0409))            # LCIDINVOKE
    d += _rec(0x0003, struct.pack("<H", CODEPAGE))          # CODEPAGE
    d += _rec(0x0004, enc(project_name))                    # NAME
    d += _rec(0x0005, b"") + _rec(0x0040, b"")              # DOCSTRING (+ unicode)
    d += _rec(0x0006, b"") + _rec(0x003D, b"")              # HELPFILEPATH 1 and 2
    d += _rec(0x0007, struct.pack("<I", 0))                 # HELPCONTEXT
    d += _rec(0x0008, struct.pack("<I", 0))                 # LIBFLAGS
    d += struct.pack("<HIIH", 0x0009, 4, 1, 0)             # VERSION (reserved size = 4)
    d += _rec(0x000C, b"") + _rec(0x003C, b"")              # CONSTANTS (+ unicode)
    # No references: the code only uses VBA and the host (PowerPoint) libraries.
    d += _rec(0x000F, struct.pack("<H", len(modules)))      # PROJECTMODULES count
    d += _rec(0x0013, struct.pack("<H", 0xFFFF))            # PROJECTCOOKIE
    for name, _source in modules:
        d += _rec(0x0019, enc(name))                        # MODULENAME
        d += _rec(0x0047, u16(name))                        # MODULENAMEUNICODE
        d += _rec(0x001A, enc(name)) + _rec(0x0032, u16(name))   # STREAMNAME (+ unicode)
        d += _rec(0x001C, b"") + _rec(0x0048, b"")          # DOCSTRING (+ unicode)
        d += _rec(0x0031, struct.pack("<I", 0))             # OFFSET: source at stream start
        d += _rec(0x001E, struct.pack("<I", 0))             # HELPCONTEXT
        d += _rec(0x002C, struct.pack("<H", 0xFFFF))        # COOKIE
        d += _rec(0x0021, b"")                              # TYPE: procedural module
        d += _rec(0x002B, b"")                              # module terminator
    d += _rec(0x0010, b"")                                  # dir terminator
    return bytes(d)


def _encrypt(project_id, data, seed=0x42):
    """MS-OVBA 2.4.3.2 data encryption, used for the CMG/DPB/GC fields."""
    version = 2
    project_key = sum(project_id.encode("cp1252")) & 0xFF
    out = bytearray([seed, seed ^ version, seed ^ project_key])
    unencrypted1 = project_key
    encrypted1 = out[2]
    encrypted2 = out[1]
    ignored = (seed & 6) // 2
    payload = bytes([0] * ignored) + struct.pack("<I", len(data)) + data
    for byte in payload:
        enc = byte ^ ((encrypted2 + unencrypted1) & 0xFF)
        out.append(enc)
        encrypted2, encrypted1, unencrypted1 = encrypted1, enc, byte
    return out.hex().upper()


def _project_stream(project_name, modules):
    project_id = "{" + str(uuid.uuid4()).upper() + "}"
    lines = [f'ID="{project_id}"']
    lines += [f"Module={name}" for name, _ in modules]
    lines += [f'Name="{project_name}"', 'HelpContextID="0"', 'VersionCompatible32="393222000"',
              f'CMG="{_encrypt(project_id, bytes(4))}"',
              f'DPB="{_encrypt(project_id, bytes(1))}"',
              f'GC="{_encrypt(project_id, bytes([0xFF]))}"',
              "", "[Host Extender Info]",
              "&H00000001={3832D640-CF90-11CF-8E43-00A0C911005A};VBE;&H00000000",
              "", "[Workspace]"]
    lines += [f"{name}=0, 0, 0, 0, C" for name, _ in modules]
    return ("\r\n".join(lines) + "\r\n").encode("cp1252")


def _projectwm_stream(modules):
    out = bytearray()
    for name, _ in modules:
        out += name.encode("cp1252") + b"\0" + name.encode("utf-16-le") + b"\0\0"
    return bytes(out + b"\0\0")


# ---------------------------------------------------------------------------
# MS-CFB compound file (version 3, 512-byte sectors)

FREESECT, ENDOFCHAIN, FATSECT, NOSTREAM = 0xFFFFFFFF, 0xFFFFFFFE, 0xFFFFFFFD, 0xFFFFFFFF


def _cfb(tree):
    """tree: {name: bytes | dict} -> compound file bytes."""
    entries = [{"name": "Root Entry", "type": 5, "children": [], "data": b""}]

    def add(node, parent_index):
        for name, value in node.items():
            entry = {"name": name, "type": 1 if isinstance(value, dict) else 2,
                     "children": [], "data": b"" if isinstance(value, dict) else value}
            entries.append(entry)
            index = len(entries) - 1
            entries[parent_index]["children"].append(index)
            if isinstance(value, dict):
                add(value, index)

    add(tree, 0)
    for e in entries:
        e.update(left=NOSTREAM, right=NOSTREAM, child=NOSTREAM, start=ENDOFCHAIN, size=0)

    def key(i):
        name = entries[i]["name"]
        return (len(name), name.upper())

    def balanced(indexes):
        if not indexes:
            return NOSTREAM
        mid = len(indexes) // 2
        root = indexes[mid]
        entries[root]["left"] = balanced(indexes[:mid])
        entries[root]["right"] = balanced(indexes[mid + 1:])
        return root

    for e in entries:
        if e["children"]:
            e["child"] = balanced(sorted(e["children"], key=key))

    # Small streams go to the mini stream, large ones to regular sectors.
    mini = bytearray()
    minifat = []
    big = []
    for e in entries[1:]:
        if e["type"] != 2:
            continue
        data = e["data"]
        e["size"] = len(data)
        if len(data) == 0:
            continue
        if len(data) < 4096:
            first = len(mini) // 64
            count = (len(data) + 63) // 64
            mini += data + b"\0" * (count * 64 - len(data))
            minifat += [first + k + 1 for k in range(count - 1)] + [ENDOFCHAIN]
            e["start"] = first
        else:
            big.append(e)

    def sectors(nbytes):
        return (nbytes + 511) // 512

    dir_bytes_len = ((len(entries) + 3) // 4) * 512
    minifat_bytes = b"".join(struct.pack("<I", v) for v in minifat)
    n_dir = sectors(dir_bytes_len)
    n_minifat = sectors(len(minifat_bytes))
    n_mini = sectors(len(mini))
    n_big = sum(sectors(len(e["data"])) for e in big)
    n_fat = 1
    while True:
        total = n_fat + n_dir + n_minifat + n_mini + n_big
        if total <= n_fat * 128:
            break
        n_fat += 1
    if n_fat > 109:
        raise ValueError("file too large for this simple writer")

    fat = []
    layout = []          # (bytes) in sector order

    def alloc(count, data, marker=None):
        first = len(fat)
        for k in range(count):
            fat.append(marker if marker is not None else (first + k + 1 if k < count - 1 else ENDOFCHAIN))
        if data is not None:
            layout.append(data + b"\0" * (count * 512 - len(data)))
        return first if count else ENDOFCHAIN

    alloc(n_fat, None, FATSECT)
    fat_ids = list(range(n_fat))
    dir_start = len(fat)
    alloc(n_dir, b"")  # placeholder, filled after starts are known
    dir_layout_index = len(layout) - 1
    minifat_start = alloc(n_minifat, minifat_bytes) if n_minifat else ENDOFCHAIN
    mini_start = alloc(n_mini, bytes(mini)) if n_mini else ENDOFCHAIN
    for e in big:
        e["start"] = alloc(sectors(len(e["data"])), e["data"])
    entries[0]["start"] = mini_start
    entries[0]["size"] = len(mini)

    d = bytearray()
    for e in entries:
        name = e["name"].encode("utf-16-le")
        d += name + b"\0" * (64 - len(name))
        d += struct.pack("<HBB", len(name) + 2, e["type"], 1)
        d += struct.pack("<III", e["left"], e["right"], e["child"])
        d += b"\0" * 16 + struct.pack("<I", 0) + b"\0" * 16
        d += struct.pack("<IQ", e["start"] if e["type"] != 1 else 0, e["size"])
    while len(d) % 512:
        d += b"\0" * 64 + struct.pack("<HBB", 0, 0, 0) + struct.pack("<III", NOSTREAM, NOSTREAM, NOSTREAM) + b"\0" * 48
    layout[dir_layout_index] = bytes(d)

    fat += [FREESECT] * (n_fat * 128 - len(fat))
    fat_bytes = b"".join(struct.pack("<I", v) for v in fat)

    header = bytearray()
    header += bytes.fromhex("D0CF11E0A1B11AE1") + b"\0" * 16
    header += struct.pack("<HHHHH", 0x003E, 0x0003, 0xFFFE, 9, 6) + b"\0" * 6
    header += struct.pack("<IIII", 0, n_fat, dir_start, 0)
    header += struct.pack("<IIIII", 4096, minifat_start, n_minifat, ENDOFCHAIN, 0)
    difat = fat_ids + [FREESECT] * (109 - len(fat_ids))
    header += b"".join(struct.pack("<I", v) for v in difat)
    assert len(header) == 512

    body = bytearray(fat_bytes)
    for chunk in layout:
        body += chunk
    return bytes(header) + bytes(body)


def vba_project_bin(modules, project_name="VBAProject"):
    """modules: list of (module_name, source_text). Source must be ASCII."""
    vba = {"_VBA_PROJECT": bytes([0xCC, 0x61, 0xFF, 0xFF, 0x00, 0x00, 0x00]),
           "dir": compress(_dir_stream(project_name, modules))}
    for name, source in modules:
        text = source.replace("\r\n", "\n").replace("\n", "\r\n")
        if not text.startswith("Attribute VB_Name"):
            text = f'Attribute VB_Name = "{name}"\r\n' + text
        vba[name] = compress(text.encode("cp1252"))
    tree = {"VBA": vba,
            "PROJECT": _project_stream(project_name, modules),
            "PROJECTwm": _projectwm_stream(modules)}
    return _cfb(tree)


# ---------------------------------------------------------------------------
# Wrap into an OOXML package

MAIN_TYPES = {
    ".pptm": "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml",
    ".ppam": "application/vnd.ms-powerpoint.addin.macroEnabled.main+xml",
}
VBA_TYPE = "application/vnd.ms-office.vbaProject"
VBA_REL = "http://schemas.microsoft.com/office/2006/relationships/vbaProject"


def build_package(base_pptx, out_path, modules):
    """Copy base_pptx into a macro-enabled file holding the modules.

    out_path ends in .pptm (a presentation) or .ppam (an add-in). PowerPoint for Mac cannot
    save an add-in itself (not in Save As, and SaveAs rejects the format), but it loads this one.
    """
    out_path = Path(out_path)
    main_type = MAIN_TYPES[out_path.suffix.lower()]
    bin_data = vba_project_bin(modules)
    src = zipfile.ZipFile(base_pptx)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as dst:
        for item in src.infolist():
            data = src.read(item.filename)
            if item.filename == "[Content_Types].xml":
                text = data.decode("utf-8")
                text = text.replace(
                    "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml",
                    main_type)
                # An Override, not a Default for ".bin": the base file may already use that
                # extension for something else (python-pptx: printer settings), and an add-in
                # whose VBA part has the wrong type is refused ("cannot load the add-in").
                text = text.replace(
                    "</Types>",
                    f'<Override PartName="/ppt/vbaProject.bin" ContentType="{VBA_TYPE}"/></Types>')
                data = text.encode("utf-8")
            elif item.filename == "ppt/_rels/presentation.xml.rels":
                text = data.decode("utf-8")
                text = text.replace(
                    "</Relationships>",
                    f'<Relationship Id="rIdVba1" Type="{VBA_REL}" Target="vbaProject.bin"/></Relationships>')
                data = text.encode("utf-8")
            dst.writestr(item, data)
        dst.writestr("ppt/vbaProject.bin", bin_data)
    out_path.write_bytes(buf.getvalue())
    return out_path
