var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function __init() {
  return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};

// shims/buffer.js
var init_buffer = __esm({
  "shims/buffer.js"() {
    "use strict";
  }
});

// entries/qr-read.js
init_buffer();

// node_modules/zxing-wasm/dist/es/reader/index.js
init_buffer();

// node_modules/zxing-wasm/dist/es/share.js
init_buffer();
var e = [
  [
    "All",
    "*",
    "*",
    "     ",
    0,
    "All"
  ],
  [
    "AllReadable",
    "*",
    "r",
    "     ",
    0,
    "All Readable"
  ],
  [
    "AllCreatable",
    "*",
    "w",
    "     ",
    0,
    "All Creatable"
  ],
  [
    "AllLinear",
    "*",
    "l",
    "     ",
    0,
    "All Linear"
  ],
  [
    "AllMatrix",
    "*",
    "m",
    "     ",
    0,
    "All Matrix"
  ],
  [
    "AllGS1",
    "*",
    "G",
    "     ",
    0,
    "All GS1"
  ],
  [
    "AllRetail",
    "*",
    "R",
    "     ",
    0,
    "All Retail"
  ],
  [
    "AllIndustrial",
    "*",
    "I",
    "     ",
    0,
    "All Industrial"
  ],
  [
    "Codabar",
    "F",
    " ",
    "lrw  ",
    18,
    "Codabar"
  ],
  [
    "Code39",
    "A",
    " ",
    "lrw I",
    8,
    "Code 39"
  ],
  [
    "Code39Std",
    "A",
    "s",
    "lrw I",
    8,
    "Code 39 Standard"
  ],
  [
    "Code39Ext",
    "A",
    "e",
    "lr  I",
    9,
    "Code 39 Extended"
  ],
  [
    "Code32",
    "A",
    "2",
    "lr  I",
    129,
    "Code 32"
  ],
  [
    "PZN",
    "A",
    "p",
    "lr  I",
    52,
    "Pharmazentralnummer"
  ],
  [
    "Code93",
    "G",
    " ",
    "lrw I",
    25,
    "Code 93"
  ],
  [
    "Code128",
    "C",
    " ",
    "lrwGI",
    20,
    "Code 128"
  ],
  [
    "ITF",
    "I",
    " ",
    "lrw I",
    3,
    "ITF"
  ],
  [
    "ITF14",
    "I",
    "4",
    "lr  I",
    89,
    "ITF-14"
  ],
  [
    "DataBar",
    "e",
    " ",
    "lr GR",
    29,
    "DataBar"
  ],
  [
    "DataBarOmni",
    "e",
    "o",
    "lr GR",
    29,
    "DataBar Omni"
  ],
  [
    "DataBarStk",
    "e",
    "s",
    "lr GR",
    79,
    "DataBar Stacked"
  ],
  [
    "DataBarStkOmni",
    "e",
    "O",
    "lr GR",
    80,
    "DataBar Stacked Omni"
  ],
  [
    "DataBarLtd",
    "e",
    "l",
    "lr GR",
    30,
    "DataBar Limited"
  ],
  [
    "DataBarExp",
    "e",
    "e",
    "lr GR",
    31,
    "DataBar Expanded"
  ],
  [
    "DataBarExpStk",
    "e",
    "E",
    "lr GR",
    81,
    "DataBar Expanded Stacked"
  ],
  [
    "EANUPC",
    "E",
    " ",
    "lr  R",
    15,
    "EAN/UPC"
  ],
  [
    "EAN13",
    "E",
    "1",
    "lrw R",
    15,
    "EAN-13"
  ],
  [
    "EAN8",
    "E",
    "8",
    "lrw R",
    10,
    "EAN-8"
  ],
  [
    "EAN5",
    "E",
    "5",
    "l   R",
    12,
    "EAN-5"
  ],
  [
    "EAN2",
    "E",
    "2",
    "l   R",
    11,
    "EAN-2"
  ],
  [
    "ISBN",
    "E",
    "i",
    "lr  R",
    69,
    "ISBN"
  ],
  [
    "UPCA",
    "E",
    "a",
    "lrw R",
    34,
    "UPC-A"
  ],
  [
    "UPCE",
    "E",
    "e",
    "lrw R",
    37,
    "UPC-E"
  ],
  [
    "Telepen",
    "B",
    " ",
    "lr  I",
    32,
    "Telepen"
  ],
  [
    "TelepenAlpha",
    "B",
    "0",
    "lr  I",
    32,
    "Telepen Alpha"
  ],
  [
    "TelepenNumeric",
    "B",
    "1",
    "lr  I",
    87,
    "Telepen Numeric"
  ],
  [
    "OtherBarcode",
    "X",
    " ",
    " r   ",
    0,
    "Other barcode"
  ],
  [
    "DXFilmEdge",
    "X",
    "x",
    "lr   ",
    147,
    "DX Film Edge"
  ],
  [
    "PDF417",
    "L",
    " ",
    "mrw  ",
    55,
    "PDF417"
  ],
  [
    "CompactPDF417",
    "L",
    "c",
    "mr   ",
    56,
    "Compact PDF417"
  ],
  [
    "MicroPDF417",
    "L",
    "m",
    "mr   ",
    84,
    "MicroPDF417"
  ],
  [
    "Aztec",
    "z",
    " ",
    "mr G ",
    92,
    "Aztec"
  ],
  [
    "AztecCode",
    "z",
    "c",
    "mrwG ",
    92,
    "Aztec Code"
  ],
  [
    "AztecRune",
    "z",
    "r",
    "mr   ",
    128,
    "Aztec Rune"
  ],
  [
    "QRCode",
    "Q",
    " ",
    "mrwG ",
    58,
    "QR Code"
  ],
  [
    "QRCodeModel1",
    "Q",
    "1",
    "mr   ",
    0,
    "QR Code Model 1"
  ],
  [
    "QRCodeModel2",
    "Q",
    "2",
    "mr   ",
    58,
    "QR Code Model 2"
  ],
  [
    "MicroQRCode",
    "Q",
    "m",
    "mr   ",
    97,
    "Micro QR Code"
  ],
  [
    "RMQRCode",
    "Q",
    "r",
    "mr G ",
    145,
    "rMQR Code"
  ],
  [
    "DataMatrix",
    "d",
    " ",
    "mrwG ",
    71,
    "Data Matrix"
  ],
  [
    "MaxiCode",
    "U",
    " ",
    "mr   ",
    57,
    "MaxiCode"
  ]
];
var t = {
  DataBarExpanded: "DataBarExp",
  DataBarLimited: "DataBarLtd",
  "Linear-Codes": "AllLinear",
  "Matrix-Codes": "AllMatrix",
  Any: "All",
  rMQRCode: "RMQRCode"
};
var n = e.map((e2) => e2[5]);
var r = e.filter((e2) => e2[1] === "*").map((e2) => e2[0]);
var i = e.filter((e2) => e2[1] !== "*").map((e2) => e2[0]);
var o = e.filter((e2) => e2[2] === " ").map((e2) => e2[0]);
var s = e.filter((e2) => e2[3][0] === "l").map((e2) => e2[0]);
var l = e.filter((e2) => e2[3][0] === "m").map((e2) => e2[0]);
var d = e.filter((e2) => e2[3][1] === "r").map((e2) => e2[0]);
var f = e.filter((e2) => e2[3][2] === "w" || e2[4] !== 0).map((e2) => e2[0]);
var p = e.filter((e2) => e2[3][3] === "G").map((e2) => e2[0]);
var m = e.filter((e2) => e2[3][4] === "R").map((e2) => e2[0]);
var h = e.filter((e2) => e2[3][4] === "I").map((e2) => e2[0]);
function y(e2) {
  var n2;
  return (n2 = t[e2]) == null ? e2 : n2;
}
function b(e2) {
  return e2.map(y).join(",");
}
var x = [
  "LocalAverage",
  "GlobalHistogram",
  "FixedThreshold",
  "BoolCast"
];
function C(e2) {
  return x.indexOf(e2);
}
var w = /* @__PURE__ */ "Unknown.ASCII.ISO8859_1.ISO8859_2.ISO8859_3.ISO8859_4.ISO8859_5.ISO8859_6.ISO8859_7.ISO8859_8.ISO8859_9.ISO8859_10.ISO8859_11.ISO8859_13.ISO8859_14.ISO8859_15.ISO8859_16.Cp437.Cp1250.Cp1251.Cp1252.Cp1256.Shift_JIS.Big5.GB2312.GB18030.EUC_JP.EUC_KR.UTF16BE.UTF8.UTF16LE.UTF32BE.UTF32LE.BINARY".split(".");
function E(e2) {
  return e2 === "UnicodeBig" ? w.indexOf("UTF16BE") : w.indexOf(e2);
}
var D = [
  "Text",
  "Binary",
  "Mixed",
  "GS1",
  "ISO15434",
  "UnknownECI"
];
function k(e2) {
  return D[e2];
}
var A = [
  "Ignore",
  "Read",
  "Require"
];
function M(e2) {
  return A.indexOf(e2);
}
var N = [
  "Plain",
  "ECI",
  "HRI",
  "Escaped",
  "Hex",
  "HexECI"
];
function F(e2) {
  return N.indexOf(e2);
}
var I = {
  formats: [],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  tryDenoise: false,
  binarizer: "LocalAverage",
  isPure: false,
  downscaleFactor: 3,
  downscaleThreshold: 500,
  minLineCount: 2,
  maxNumberOfSymbols: 255,
  validateOptionalChecksum: false,
  returnErrors: false,
  eanAddOnSymbol: "Ignore",
  textMode: "HRI",
  characterSet: "Unknown",
  tryCode39ExtendedMode: true
};
function L(e2) {
  var t2;
  return {
    ...e2,
    formats: b(e2.formats),
    binarizer: C(e2.binarizer),
    eanAddOnSymbol: M(e2.eanAddOnSymbol),
    textMode: F(e2.textMode),
    characterSet: E(e2.characterSet),
    tryCode39ExtendedMode: (t2 = e2.tryCode39ExtendedMode) == null || t2
  };
}
function R(e2) {
  return {
    ...e2,
    orientation: e2.rotation,
    format: e2.format,
    symbology: e2.symbology,
    contentType: k(e2.contentType)
  };
}
var B = {
  format: "QRCode",
  readerInit: false,
  forceSquareDataMatrix: false,
  ecLevel: "",
  scale: 1,
  sizeHint: 0,
  rotate: 0,
  invert: false,
  withHRT: false,
  withQuietZones: true,
  addHRT: false,
  addQuietZones: true,
  options: ""
};
function H(e2, t2) {
  let n2 = e2.byteLength >> 2;
  for (let r2 = 0; r2 < n2; r2 += 1024) {
    let i2 = Math.min(r2 + 1024, n2);
    for (let n3 = r2; n3 < i2; n3++) {
      let r3 = n3 << 2;
      t2[n3] = 306 * e2[r3] + 601 * e2[r3 + 1] + 117 * e2[r3 + 2] + 512 >> 10;
    }
  }
}
var G = { locateFile: (e2, t2) => {
  let n2 = e2.match(/_(.+?)\.wasm$/);
  return n2 ? `https://fastly.jsdelivr.net/npm/zxing-wasm@3.1.7/dist/${n2[1]}/${e2}` : t2 + e2;
} };
var K = /* @__PURE__ */ new WeakMap();
function q(e2, t2) {
  return Object.is(e2, t2) || Object.keys(e2).length === Object.keys(t2).length && Object.keys(e2).every((n2) => Object.prototype.hasOwnProperty.call(t2, n2) && e2[n2] === t2[n2]);
}
function J(e2) {
  let { overrides: t2, equalityFn: n2 = q, fireImmediately: r2 = false } = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {};
  var i2;
  let [a2, o2] = (i2 = K.get(e2)) == null ? [G] : i2, s2 = t2 == null ? a2 : t2, c2;
  if (r2) {
    if (o2 && (c2 = n2(a2, s2))) return o2;
    let t3 = e2({ ...s2 });
    return K.set(e2, [s2, t3]), t3;
  }
  (c2 == null ? n2(a2, s2) : c2) || K.set(e2, [s2]);
}
async function X(e2, t2) {
  let n2 = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : I, r2 = {
    ...I,
    ...n2
  }, i2 = await J(e2, { fireImmediately: true }), a2, o2 = L(r2);
  if ("width" in t2 && "height" in t2 && "data" in t2) {
    let { width: e3, height: n3 } = t2, r3 = t2.data.buffer === i2.HEAPU8.buffer ? t2.data.slice() : t2.data, s2 = r3.byteLength / 4, c2 = i2._malloc(s2);
    if (!c2) throw Error(`Failed to allocate ${s2} bytes in WASM memory`);
    try {
      H(r3, i2.HEAPU8.subarray(c2, c2 + s2)), a2 = i2.readBarcodesFromPixmap(c2, e3, n3, o2);
    } finally {
      i2._free(c2);
    }
  } else {
    let e3;
    if ("buffer" in t2) e3 = t2;
    else if ("byteLength" in t2) e3 = new Uint8Array(t2);
    else if ("size" in t2) {
      let n4 = typeof t2.arrayBuffer == "function" ? await t2.arrayBuffer() : await new Promise((e4, n5) => {
        let r3 = new FileReader();
        r3.onload = () => e4(r3.result), r3.onerror = () => n5(r3.error), r3.onabort = () => n5(new DOMException("File reading aborted", "AbortError")), r3.readAsArrayBuffer(t2);
      });
      e3 = new Uint8Array(n4);
    } else throw TypeError("Invalid input type");
    let n3 = i2._malloc(e3.byteLength);
    if (!n3) throw Error(`Failed to allocate ${e3.byteLength} bytes in WASM memory`);
    try {
      i2.HEAPU8.set(e3, n3), a2 = i2.readBarcodesFromImage(n3, e3.byteLength, o2);
    } finally {
      i2._free(n3);
    }
  }
  try {
    let e3 = [], t3 = a2.size();
    for (let n3 = 0; n3 < t3; ++n3) e3.push(R(a2.get(n3)));
    return e3;
  } finally {
    a2.delete();
  }
}
var Q = {
  ...I,
  formats: [...I.formats]
};
var $ = { ...B };

// node_modules/zxing-wasm/dist/es/reader/index.js
function me(e2, t2, n2) {
  return t2 in e2 ? Object.defineProperty(e2, t2, {
    value: n2,
    enumerable: true,
    configurable: true,
    writable: true
  }) : e2[t2] = n2, e2;
}
async function x2() {
  let e2 = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : {};
  var t2, n2, r2 = e2, i2 = !!globalThis.window, a2 = !!globalThis.WorkerGlobalScope;
  (n2 = globalThis.process) != null && (t2 = n2.versions) != null && t2.node && globalThis.process;
  var o2 = (e3, t3) => {
    throw t3;
  }, s2 = void 0, c2 = "";
  function l2(e3) {
    return r2.locateFile ? r2.locateFile(e3, c2) : c2 + e3;
  }
  var u2, d2;
  if (i2 || a2 || typeof fetch == "function") {
    try {
      c2 = new URL(".", s2).href;
    } catch {
    }
    a2 && (d2 = (e3) => {
      var t3 = new XMLHttpRequest();
      return t3.open("GET", e3, false), t3.responseType = "arraybuffer", t3.send(null), new Uint8Array(t3.response);
    }), u2 = async (e3) => {
      var t3 = await fetch(e3, { credentials: "same-origin" });
      if (t3.ok) return t3.arrayBuffer();
      throw Error(t3.status + " : " + t3.url);
    };
  }
  console.log.bind(console);
  var f2 = console.error.bind(console), p2, m2 = false, h2;
  class g2 {
  }
  class _2 extends g2 {
    constructor(e3) {
      super(), this.excPtr = e3;
    }
  }
  function ee() {
    return pn.buffer;
  }
  function te() {
    var e3;
    if (!(b2 != null && (e3 = b2.buffer) != null && e3.resizable)) {
      var t3 = ee();
      b2 = new Int8Array(t3), K2 = new Int16Array(t3), r2.HEAPU8 = L2 = new Uint8Array(t3), J2 = new Uint16Array(t3), q2 = new Int32Array(t3), E2 = new Uint32Array(t3), gt = new Float32Array(t3), _t = new Float64Array(t3);
    }
  }
  function ne() {
    var e3 = r2.preRun;
    e3 && (typeof e3 == "function" && (e3 = [e3]), x3.push(...e3)), fe(x3);
  }
  function re() {
    $2.ra();
  }
  function ie() {
    var e3 = r2.postRun;
    e3 && (typeof e3 == "function" && (e3 = [e3]), pe.push(...e3)), fe(pe);
  }
  function v2(e3) {
    var t3;
    throw (t3 = r2.onAbort) == null || t3.call(r2, e3), e3 = `Aborted(${e3})`, f2(e3), m2 = true, e3 += ". Build with -sASSERTIONS for more info.", new WebAssembly.RuntimeError(e3);
  }
  var y2;
  function ae() {
    return l2("zxing_reader.wasm");
  }
  function oe(e3) {
    if (e3 == y2 && p2) return new Uint8Array(p2);
    if (d2) return d2(e3);
    throw "both async and sync fetching of the wasm failed";
  }
  async function se(e3) {
    if (!p2) try {
      return await u2(e3);
    } catch {
    }
    return oe(e3);
  }
  async function ce(e3, t3) {
    try {
      var n3 = await se(e3);
      return await WebAssembly.instantiate(n3, t3);
    } catch (e4) {
      f2(`failed to asynchronously prepare wasm: ${e4}`), v2(e4);
    }
  }
  async function le(e3, t3, n3) {
    if (!e3) try {
      var r3 = fetch(t3, { credentials: "same-origin" });
      return await WebAssembly.instantiateStreaming(r3, n3);
    } catch (e4) {
      f2(`wasm streaming compile failed: ${e4}`), f2("falling back to ArrayBuffer instantiation");
    }
    return ce(t3, n3);
  }
  function ue() {
    return { a: gn };
  }
  class de {
    constructor(e3) {
      me(this, "name", "ExitStatus"), this.message = `Program terminated with exit(${e3})`, this.status = e3;
    }
  }
  var b2, fe = (e3) => {
    for (; e3.length > 0; ) e3.shift()(r2);
  }, pe = [], x3 = [], S3 = true, C2 = (e3) => on(e3), w2 = () => cn(), he2 = [], T3 = (e3) => {
    var t3 = he2[e3];
    return t3 || (he2[e3] = t3 = mn.get(e3)), t3;
  }, E2;
  class ge {
    set_type(e3) {
      E2[this.ptr + 4 >> 2] = e3;
    }
    get_type() {
      return E2[this.ptr + 4 >> 2];
    }
    set_destructor(e3) {
      E2[this.ptr + 8 >> 2] = e3;
    }
    get_destructor() {
      return E2[this.ptr + 8 >> 2];
    }
    set_caught(e3) {
      e3 = +!!e3, b2[this.ptr + 12] = e3;
    }
    get_caught() {
      return b2[this.ptr + 12] != 0;
    }
    set_rethrown(e3) {
      e3 = +!!e3, b2[this.ptr + 13] = e3;
    }
    get_rethrown() {
      return b2[this.ptr + 13] != 0;
    }
    init(e3, t3) {
      this.set_adjusted_ptr(0), this.set_type(e3), this.set_destructor(t3);
    }
    set_adjusted_ptr(e3) {
      E2[this.ptr + 16 >> 2] = e3;
    }
    get_adjusted_ptr() {
      return E2[this.ptr + 16 >> 2];
    }
    constructor(e3) {
      this.excPtr = e3, this.ptr = e3 - 24;
    }
  }
  var D2 = [], _e = 0, O2 = null, k2 = (e3) => an(e3), ve = (e3) => {
    var t3 = O2 == null ? void 0 : O2.excPtr;
    if (!t3) return k2(0), 0;
    var n3 = new ge(t3);
    n3.set_adjusted_ptr(t3);
    var r3 = n3.get_type();
    if (!r3) return k2(0), t3;
    for (var i3 of e3) {
      if (!i3 || i3 === r3) break;
      var a3 = n3.ptr + 16;
      if (dn(i3, r3, a3)) return k2(i3), t3;
    }
    return k2(r3), t3;
  }, ye = (e3) => {
    throw e3;
  }, be = (e3) => {
    throw e3;
  };
  function A2(e3) {
    return this.fromWireType(E2[e3 >> 2]);
  }
  var xe = (e3) => {
    for (; e3.length; ) {
      var t3 = e3.pop();
      e3.pop()(t3);
    }
  }, Se = (e3) => sn(e3), Ce = {}, we = {}, j2 = {};
  class M2 extends Error {
    constructor(e3) {
      super(e3), this.name = "BindingError";
    }
  }
  var N2 = (e3) => {
    throw new M2(e3);
  }, Te = {};
  function Ee(e3, t3) {
    let n3 = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : {};
    var r3 = t3.name;
    if (e3 || N2(`type "${r3}" must have a positive integer typeid pointer`), j2[e3]) {
      if (n3.ignoreDuplicateRegistrations) return;
      N2(`Cannot register type '${r3}' twice`);
    }
    if (j2[e3] = t3, delete Te[e3], we[e3]) {
      var i3 = we[e3];
      delete we[e3], i3.forEach((e4) => e4());
    }
  }
  function P2(e3, t3) {
    return Ee(e3, t3, arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : {});
  }
  class De extends Error {
    constructor(e3) {
      super(e3), this.name = "InternalError";
    }
  }
  var F2 = (e3) => {
    throw new De(e3);
  }, I2 = (e3, t3, n3) => {
    e3.forEach((e4) => Te[e4] = t3);
    function r3(t4) {
      var r4 = n3(t4);
      r4.length !== e3.length && F2("Mismatched type converter count");
      for (var i4 = 0; i4 < e3.length; ++i4) P2(e3[i4], r4[i4]);
    }
    var i3 = Array(t3.length), a3 = [], o3 = 0;
    for (let [e4, n4] of t3.entries()) if (j2[n4]) i3[e4] = j2[n4];
    else {
      var s3, c3, l3;
      a3.push(n4), ((l3 = (s3 = we)[c3 = n4]) == null ? s3[c3] = [] : l3).push(() => {
        i3[e4] = j2[n4], ++o3, o3 === a3.length && r3(i3);
      });
    }
    a3.length === 0 && r3(i3);
  }, L2, Oe = (e3, t3) => L2.fill(0, e3, e3 + t3), R2 = (e3) => {
    for (var t3 = ""; ; ) {
      var n3 = L2[e3++];
      if (!n3) return t3;
      t3 += String.fromCharCode(n3);
    }
  }, ke = false, Ae = () => {
  }, je = (e3) => {
    e3.smartPtr ? e3.smartPtrType.rawDestructor(e3.smartPtr) : e3.ptrType.registeredClass.rawDestructor(e3.ptr);
  }, Me = (e3) => {
    --e3.count.value, e3.count.value === 0 && je(e3);
  }, z = (e3) => globalThis.FinalizationRegistry ? (ke = new FinalizationRegistry((e4) => {
    Me(e4.$$);
  }), z = (e4) => {
    var t3 = e4.$$;
    if (t3.smartPtr) {
      var n3 = { $$: t3 };
      ke.register(e4, n3, e4);
    }
    return e4;
  }, Ae = (e4) => ke.unregister(e4), z(e3)) : (z = (e4) => e4, e3), Ne = [], Pe = (e3) => ({
    count: e3.count,
    deleteScheduled: e3.deleteScheduled,
    preservePointerOnDelete: e3.preservePointerOnDelete,
    ptr: e3.ptr,
    ptrType: e3.ptrType,
    smartPtr: e3.smartPtr,
    smartPtrType: e3.smartPtrType
  }), Fe = (e3) => {
    N2((function(e4) {
      return e4.$$.ptrType.registeredClass.name;
    })(e3) + " instance already deleted");
  };
  function B2() {
  }
  function Ie(e3, t3, n3, r3, i3, a3, o3, s3) {
    this.name = e3, this.constructor = t3, this.instancePrototype = n3, this.rawDestructor = r3, this.baseClass = i3, this.getActualType = a3, this.upcast = o3, this.downcast = s3, this.pureVirtualFunctions = [];
  }
  var Le = (e3) => {
    if (e3 === null) return "null";
    var t3 = typeof e3;
    return t3 === "object" || t3 === "array" || t3 === "function" ? e3.toString() : "" + e3;
  }, Re = (e3, t3, n3) => {
    for (; t3 !== n3; ) t3.upcast || N2(`Expected null or instance of ${n3.name}, got an instance of ${t3.name}`), e3 = t3.upcast(e3), t3 = t3.baseClass;
    return e3;
  };
  function ze(e3, t3) {
    if (t3 === null) return this.isReference && N2(`null is not a valid ${this.name}`), 0;
    t3.$$ || N2(`Cannot pass "${Le(t3)}" as a ${this.name}`), t3.$$.ptr || N2(`Cannot pass deleted object as a pointer of type ${this.name}`);
    var n3 = t3.$$.ptrType.registeredClass;
    return Re(t3.$$.ptr, n3, this.registeredClass);
  }
  var Be = [], V = [
    0,
    1,
    ,
    1,
    null,
    1,
    true,
    1,
    false,
    1
  ], H2 = {
    toValue: (e3) => (e3 || N2(`Cannot use deleted val. handle = ${e3}`), V[e3]),
    toHandle: (e3) => {
      switch (e3) {
        case void 0:
          return 2;
        case null:
          return 4;
        case true:
          return 6;
        case false:
          return 8;
        default: {
          let t3 = Be.pop() || V.length;
          return V[t3] = e3, V[t3 + 1] = 1, t3;
        }
      }
    }
  };
  function Ve(e3, t3) {
    var n3;
    if (t3 === null) return this.isReference && N2(`null is not a valid ${this.name}`), this.isSmartPointer ? (n3 = this.rawConstructor(), e3 !== null && e3.push(this.rawDestructor, n3), n3) : 0;
    t3 && t3.$$ || N2(`Cannot pass "${Le(t3)}" as a ${this.name}`), t3.$$.ptr || N2(`Cannot pass deleted object as a pointer of type ${this.name}`), !this.isConst && t3.$$.ptrType.isConst && N2(`Cannot convert argument of type ${t3.$$.smartPtrType ? t3.$$.smartPtrType.name : t3.$$.ptrType.name} to parameter type ${this.name}`);
    var r3 = t3.$$.ptrType.registeredClass;
    if (n3 = Re(t3.$$.ptr, r3, this.registeredClass), this.isSmartPointer) switch (t3.$$.smartPtr === void 0 && N2("Passing raw pointer to smart pointer is illegal"), this.sharingPolicy) {
      case 0:
        t3.$$.smartPtrType === this ? n3 = t3.$$.smartPtr : N2(`Cannot convert argument of type ${t3.$$.smartPtrType ? t3.$$.smartPtrType.name : t3.$$.ptrType.name} to parameter type ${this.name}`);
        break;
      case 1:
        n3 = t3.$$.smartPtr;
        break;
      case 2:
        if (t3.$$.smartPtrType === this) n3 = t3.$$.smartPtr;
        else {
          var i3 = t3.clone();
          n3 = this.rawShare(n3, H2.toHandle(() => i3.delete())), e3 !== null && e3.push(this.rawDestructor, n3);
        }
        break;
      default:
        N2("Unsupported sharing policy");
    }
    return n3;
  }
  var He = (e3, t3, n3) => {
    if (t3 === n3) return e3;
    if (n3.baseClass === void 0) return null;
    var r3 = He(e3, t3, n3.baseClass);
    return r3 === null ? null : n3.downcast(r3);
  }, Ue = (e3, t3) => {
    for (t3 === void 0 && N2("ptr should not be undefined"); e3.baseClass; ) t3 = e3.upcast(t3), e3 = e3.baseClass;
    return t3;
  }, We = {}, Ge = (e3, t3) => (t3 = Ue(e3, t3), We[t3]), U2 = (e3, t3) => (t3.ptrType && t3.ptr || F2("makeClassHandle requires ptr and ptrType"), !!t3.smartPtrType != !!t3.smartPtr && F2("Both smartPtrType and smartPtr must be specified"), t3.count = { value: 1 }, z(Object.create(e3, { $$: {
    value: t3,
    writable: true
  } }))), Ke = {};
  function qe(e3) {
    var t3 = this.getPointee(e3);
    if (!t3) return this.destructor(e3), null;
    var n3 = Ge(this.registeredClass, t3);
    if (n3 !== void 0) {
      if (n3.$$.count.value === 0) return n3.$$.ptr = t3, n3.$$.smartPtr = e3, n3.clone();
      var r3 = n3.clone();
      return this.destructor(e3), r3;
    }
    function i3() {
      return this.isSmartPointer ? U2(this.registeredClass.instancePrototype, {
        ptrType: this.pointeeType,
        ptr: t3,
        smartPtrType: this,
        smartPtr: e3
      }) : U2(this.registeredClass.instancePrototype, {
        ptrType: this,
        ptr: e3
      });
    }
    var a3 = Ke[this.registeredClass.getActualType(t3)];
    if (!a3) return i3.call(this);
    var o3 = this.isConst ? a3.constPointerType : a3.pointerType, s3 = He(t3, this.registeredClass, o3.registeredClass);
    return s3 === null ? i3.call(this) : this.isSmartPointer ? U2(o3.registeredClass.instancePrototype, {
      ptrType: o3,
      ptr: s3,
      smartPtrType: this,
      smartPtr: e3
    }) : U2(o3.registeredClass.instancePrototype, {
      ptrType: o3,
      ptr: s3
    });
  }
  function Je(e3, t3) {
    if (t3 === null) return this.isReference && N2(`null is not a valid ${this.name}`), 0;
    t3.$$ || N2(`Cannot pass "${Le(t3)}" as a ${this.name}`), t3.$$.ptr || N2(`Cannot pass deleted object as a pointer of type ${this.name}`), t3.$$.ptrType.isConst && N2(`Cannot convert argument of type ${t3.$$.ptrType.name} to parameter type ${this.name}`);
    var n3 = t3.$$.ptrType.registeredClass;
    return Re(t3.$$.ptr, n3, this.registeredClass);
  }
  function W2(e3, t3, n3, r3, i3, a3, o3, s3, c3, l3, u3) {
    this.name = e3, this.registeredClass = t3, this.isReference = n3, this.isConst = r3, this.isSmartPointer = i3, this.pointeeType = a3, this.sharingPolicy = o3, this.rawGetPointee = s3, this.rawConstructor = c3, this.rawShare = l3, this.rawDestructor = u3, !i3 && t3.baseClass === void 0 ? r3 ? (this.toWireType = ze, this.destructorFunction = null) : (this.toWireType = Je, this.destructorFunction = null) : this.toWireType = Ve;
  }
  var Ye = (e3, t3) => Object.defineProperty(t3, "name", { value: e3 }), Xe = {}, Ze = (e3, t3, n3) => {
    e3 = e3.replace(/p/g, "i");
    var r3 = Xe[e3];
    return r3(t3, ...n3);
  }, Qe = function(e3, t3) {
    let n3 = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : [];
    return e3.includes("j") ? Ze(e3, t3, n3) : /* @__PURE__ */ (function(e4) {
      return e4;
    })(T3(t3)(...n3));
  }, $e = (e3, t3) => function() {
    return Qe(e3, t3, [...arguments]);
  }, G2 = (e3, t3) => {
    e3 = R2(e3);
    var n3 = (function() {
      return e3.includes("j") ? $e(e3, t3) : T3(t3);
    })();
    return typeof n3 != "function" && N2(`unknown function pointer with signature ${e3}: ${t3}`), n3;
  }, et = (e3, t3, n3) => {
    if (e3[t3].overloadTable === void 0) {
      var r3 = e3[t3];
      e3[t3] = function() {
        var r4 = [...arguments];
        return e3[t3].overloadTable[r4.length] || N2(`Function '${n3}' called with an invalid number of arguments (${r4.length}) - expects one of (${e3[t3].overloadTable})!`), e3[t3].overloadTable[r4.length].apply(this, r4);
      }, e3[t3].overloadTable = [], e3[t3].overloadTable[r3.argCount] = r3;
    }
  }, tt = (e3, t3) => Object.prototype.hasOwnProperty.call(e3, t3), nt = (e3, t3, n3) => {
    tt(r2, e3) ? ((n3 === void 0 || r2[e3].overloadTable !== void 0 && r2[e3].overloadTable[n3] !== void 0) && N2(`Cannot register public name '${e3}' twice`), et(r2, e3, e3), r2[e3].overloadTable[n3] && N2(`Cannot register multiple overloads of a function with the same number of arguments (${n3})!`), r2[e3].overloadTable[n3] = t3) : (r2[e3] = t3, r2[e3].argCount = n3);
  }, rt = (e3) => {
    e3 = e3.replace(/[^a-zA-Z0-9_]/g, "$");
    var t3 = e3.charCodeAt(0);
    return t3 >= 48 && t3 <= 57 ? `_${e3}` : e3;
  }, it = (e3, t3, n3) => {
    tt(r2, e3) || F2("Replacing nonexistent public symbol"), r2[e3].overloadTable !== void 0 && n3 !== void 0 ? r2[e3].overloadTable[n3] = t3 : (r2[e3] = t3, r2[e3].argCount = n3);
  };
  class at extends Error {
  }
  var ot = (e3) => {
    var t3 = en(e3), n3 = R2(t3);
    return Z(t3), n3;
  }, st = (e3, t3) => {
    var n3 = [], r3 = {};
    throw t3.forEach(function e4(t4) {
      r3[t4] || j2[t4] || (Te[t4] ? Te[t4].forEach(e4) : (n3.push(t4), r3[t4] = true));
    }), new at(`${e3}: ` + n3.map(ot).join([", "]));
  };
  function ct(e3) {
    for (var t3 = 1; t3 < e3.length; ++t3) if (e3[t3] !== null && e3[t3].argStackAlloc) return true;
    return false;
  }
  function lt(e3) {
    for (var t3 = 1; t3 < e3.length; ++t3) if (e3[t3] !== null && e3[t3].destructorFunction === void 0) return true;
    return false;
  }
  function ut(e3, t3, n3, r3, i3, a3) {
    var o3 = t3.length;
    o3 < 2 && N2("argTypes array size mismatch! Must at least get return value and receiver (this) types!");
    var s3 = t3[1] !== null && n3 !== null, c3 = lt(t3), l3 = ct(t3), u3 = l3 && !a3 && !c3;
    l3 && !u3 && (c3 = true);
    var d3 = !t3[0].isVoid, f3 = o3 - 2, p3 = Array(f3), m3 = [], h3 = [];
    return Ye(e3, function() {
      var e4 = [...arguments];
      h3.length = 0;
      var n4;
      u3 && (n4 = w2());
      var a4;
      m3.length = s3 ? 2 : 1, m3[0] = i3, s3 && (a4 = t3[1].toWireType(h3, this), m3[1] = a4);
      for (var o4 = 0; o4 < f3; ++o4) {
        var l4 = t3[o4 + 2];
        p3[o4] = l4.toWireType(u3 && l4.argStackAlloc ? null : h3, e4[o4]), m3.push(p3[o4]);
      }
      var g3 = r3(...m3);
      return u3 && C2(n4), (function(e5) {
        if (c3) xe(h3);
        else for (var n5 = s3 ? 1 : 2; n5 < t3.length; n5++) {
          var r4 = n5 === 1 ? a4 : p3[n5 - 2];
          t3[n5].destructorFunction !== null && t3[n5].destructorFunction(r4);
        }
        if (d3) return t3[0].fromWireType(e5);
      })(g3);
    });
  }
  var dt = (e3, t3) => {
    for (var n3 = [], r3 = 0; r3 < e3; r3++) n3.push(E2[t3 + r3 * 4 >> 2]);
    return n3;
  }, ft = (e3) => {
    e3 = e3.trim();
    let t3 = e3.indexOf("(");
    return t3 === -1 ? e3 : e3.slice(0, t3);
  }, pt = [], mt = (e3) => {
    if (e3 > 9 && --V[e3 + 1] === 0) {
      var t3 = V[e3];
      V[e3] = void 0;
      var n3 = pt[e3];
      n3 && (pt[e3] = void 0, n3(t3)), Be.push(e3);
    }
  }, ht = {
    name: "emscripten::val",
    fromWireType: (e3) => {
      var t3 = H2.toValue(e3);
      return mt(e3), t3;
    },
    toWireType: (e3, t3) => H2.toHandle(t3),
    readValueFromPointer: A2,
    destructorFunction: null
  }, gt, _t, vt = (e3, t3) => {
    switch (t3) {
      case 4:
        return function(e4) {
          return this.fromWireType(gt[e4 >> 2]);
        };
      case 8:
        return function(e4) {
          return this.fromWireType(_t[e4 >> 3]);
        };
      default:
        throw TypeError(`invalid float width (${t3}): ${e3}`);
    }
  }, K2, q2, J2, yt = (e3, t3, n3) => {
    switch (t3) {
      case 1:
        return n3 ? (e4) => b2[e4] : (e4) => L2[e4];
      case 2:
        return n3 ? (e4) => K2[e4 >> 1] : (e4) => J2[e4 >> 1];
      case 4:
        return n3 ? (e4) => q2[e4 >> 2] : (e4) => E2[e4 >> 2];
      default:
        throw TypeError(`invalid integer width (${t3}): ${e3}`);
    }
  }, bt = (e3, t3, n3) => {
    let r3 = (e4, t4) => {
      let n4 = 0;
      return {
        next() {
          if (n4 >= e4) return { done: true };
          let r4 = n4;
          return n4++, {
            value: t4(r4),
            done: false
          };
        },
        [Symbol.iterator]() {
          return this;
        }
      };
    };
    e3[Symbol.iterator] || (e3[Symbol.iterator] = function() {
      let e4 = this[t3]();
      return r3(e4, (e5) => this[n3](e5));
    });
  }, xt = Object.assign({ optional: true }, ht), St = globalThis.TextDecoder && new TextDecoder(), Ct = (e3, t3, n3, r3) => {
    var i3 = t3 + n3;
    if (r3) return i3;
    for (; e3[t3] && !(t3 >= i3); ) ++t3;
    return t3;
  }, wt = function(e3) {
    let t3 = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 0, n3 = arguments.length > 2 ? arguments[2] : void 0, r3 = arguments.length > 3 ? arguments[3] : void 0;
    var i3 = Ct(e3, t3, n3, r3);
    if (i3 - t3 > 16 && e3.buffer && St) return St.decode(e3.subarray(t3, i3));
    for (var a3 = ""; t3 < i3; ) {
      var o3 = e3[t3++];
      if (!(o3 & 128)) a3 += String.fromCharCode(o3);
      else {
        var s3 = e3[t3++] & 63;
        if ((o3 & 224) == 192) a3 += String.fromCharCode((o3 & 31) << 6 | s3);
        else {
          var c3 = e3[t3++] & 63;
          if (o3 = (o3 & 240) == 224 ? (o3 & 15) << 12 | s3 << 6 | c3 : (o3 & 7) << 18 | s3 << 12 | c3 << 6 | e3[t3++] & 63, o3 < 65536) a3 += String.fromCharCode(o3);
          else {
            var l3 = o3 - 65536;
            a3 += String.fromCharCode(55296 | l3 >> 10, 56320 | l3 & 1023);
          }
        }
      }
    }
    return a3;
  }, Tt = (e3, t3, n3) => e3 ? wt(L2, e3, t3, n3) : "", Et = (e3) => {
    for (var t3 = 0, n3 = 0; n3 < e3.length; ++n3) {
      var r3 = e3.codePointAt(n3);
      r3 <= 127 ? t3++ : r3 <= 2047 ? t3 += 2 : r3 <= 65535 ? t3 += 3 : (t3 += 4, n3++);
    }
    return t3;
  }, Dt = (e3, t3, n3, r3) => {
    if (!(r3 > 0)) return 0;
    for (var i3 = n3, a3 = n3 + r3 - 1, o3 = 0; o3 < e3.length; ++o3) {
      var s3 = e3.codePointAt(o3);
      if (s3 <= 127) {
        if (n3 >= a3) break;
        t3[n3++] = s3;
      } else if (s3 <= 2047) {
        if (n3 + 1 >= a3) break;
        t3[n3++] = 192 | s3 >> 6, t3[n3++] = 128 | s3 & 63;
      } else if (s3 <= 65535) {
        if (n3 + 2 >= a3) break;
        t3[n3++] = 224 | s3 >> 12, t3[n3++] = 128 | s3 >> 6 & 63, t3[n3++] = 128 | s3 & 63;
      } else {
        if (n3 + 3 >= a3) break;
        t3[n3++] = 240 | s3 >> 18, t3[n3++] = 128 | s3 >> 12 & 63, t3[n3++] = 128 | s3 >> 6 & 63, t3[n3++] = 128 | s3 & 63, o3++;
      }
    }
    return t3[n3] = 0, n3 - i3;
  }, Ot = (e3, t3, n3) => Dt(e3, L2, t3, n3), kt = globalThis.TextDecoder ? new TextDecoder("utf-16le") : void 0, At = (e3, t3, n3) => {
    var r3 = e3 >> 1, i3 = Ct(J2, r3, t3 / 2, n3);
    if (i3 - r3 > 16 && kt) return kt.decode(J2.subarray(r3, i3));
    for (var a3 = "", o3 = r3; o3 < i3; ++o3) {
      var s3 = J2[o3];
      a3 += String.fromCharCode(s3);
    }
    return a3;
  }, jt = (e3, t3, n3) => {
    for (var r3 = "", i3 = e3 >> 2, a3 = 0; !(a3 >= t3 / 4); a3++) {
      var o3 = E2[i3 + a3];
      if (!o3 && !n3) break;
      r3 += String.fromCodePoint(o3);
    }
    return r3;
  }, Mt = (e3) => e3.length * 2, Nt = (e3) => {
    for (var t3 = 0, n3 = 0; n3 < e3.length; ++n3) e3.codePointAt(n3) > 65535 && n3++, t3 += 4;
    return t3;
  }, Pt = function(e3, t3) {
    let n3 = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 2147483647;
    if (n3 < 2) return 0;
    n3 -= 2;
    for (var r3 = t3, i3 = n3 < e3.length * 2 ? n3 / 2 : e3.length, a3 = 0; a3 < i3; ++a3) {
      var o3 = e3.charCodeAt(a3);
      K2[t3 >> 1] = o3, t3 += 2;
    }
    return K2[t3 >> 1] = 0, t3 - r3;
  }, Ft = function(e3, t3) {
    let n3 = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 2147483647;
    if (n3 < 4) return 0;
    for (var r3 = t3, i3 = r3 + n3 - 4, a3 = 0; a3 < e3.length; ++a3) {
      var o3 = e3.codePointAt(a3);
      if (o3 > 65535 && a3++, q2[t3 >> 2] = o3, t3 += 4, t3 + 4 > i3) break;
    }
    return q2[t3 >> 2] = 0, t3 - r3;
  }, It = 0, Lt = [], Rt = (e3) => {
    var t3 = Lt.length;
    return Lt.push(e3), t3;
  }, zt = (e3, t3) => {
    var n3 = j2[e3];
    return n3 === void 0 && N2(`${t3} has unknown type ${ot(e3)}`), n3;
  }, Bt = (e3, t3) => {
    for (var n3 = Array(e3), r3 = 0; r3 < e3; ++r3) n3[r3] = zt(E2[t3 + r3 * 4 >> 2], `parameter ${r3}`);
    return n3;
  }, Vt = (e3, t3, n3) => {
    var r3 = [], i3 = e3(r3, n3);
    return r3.length && (E2[t3 >> 2] = H2.toHandle(r3)), i3;
  }, Ht = {}, Ut = (e3) => {
    var t3 = Ht[e3];
    return t3 === void 0 ? R2(e3) : t3;
  }, Wt = (e3) => {
    if (e3 instanceof de || e3 == "unwind") return h2;
    o2(0, e3);
  }, Gt = () => S3 || It > 0, Kt = (e3) => {
    if (h2 = e3, !Gt()) {
      var t3;
      (t3 = r2.onExit) == null || t3.call(r2, e3), m2 = true;
    }
    o2(0, new de(e3));
  }, qt = () => {
    if (!Gt()) try {
      $t(h2);
    } catch (e3) {
      Wt(e3);
    }
  }, Jt = function(e3) {
    var t3 = [...arguments].slice(1);
    if (!m2) try {
      return e3(...t3);
    } catch (e4) {
      Wt(e4);
    } finally {
      qt();
    }
  }, Y2 = {}, Yt = () => performance.now(), Xt = (e3, t3) => Math.ceil(e3 / t3) * t3, Zt = () => 2147483648, Qt = (e3) => {
    var t3 = (e3 - pn.buffer.byteLength + 65535) / 65536 | 0;
    try {
      return pn.grow(t3), te(), 1;
    } catch {
    }
  }, $t = (e3) => {
    h2 = e3, Kt(e3);
  };
  (() => {
    let e3 = B2.prototype;
    Object.assign(e3, {
      isAliasOf(e4) {
        if (!(this instanceof B2) || !(e4 instanceof B2)) return false;
        var t4 = this.$$.ptrType.registeredClass, n3 = this.$$.ptr;
        e4.$$ = e4.$$;
        for (var r3 = e4.$$.ptrType.registeredClass, i3 = e4.$$.ptr; t4.baseClass; ) n3 = t4.upcast(n3), t4 = t4.baseClass;
        for (; r3.baseClass; ) i3 = r3.upcast(i3), r3 = r3.baseClass;
        return t4 === r3 && n3 === i3;
      },
      clone() {
        if (this.$$.ptr || Fe(this), this.$$.preservePointerOnDelete) return this.$$.count.value += 1, this;
        var e4 = z(Object.create(Object.getPrototypeOf(this), { $$: { value: Pe(this.$$) } }));
        return e4.$$.count.value += 1, e4.$$.deleteScheduled = false, e4;
      },
      delete() {
        this.$$.ptr || Fe(this), this.$$.deleteScheduled && !this.$$.preservePointerOnDelete && N2("Object already scheduled for deletion"), Ae(this), Me(this.$$), this.$$.preservePointerOnDelete || (this.$$.smartPtr = void 0, this.$$.ptr = void 0);
      },
      isDeleted() {
        return !this.$$.ptr;
      },
      deleteLater() {
        return this.$$.ptr || Fe(this), this.$$.deleteScheduled && !this.$$.preservePointerOnDelete && N2("Object already scheduled for deletion"), Ne.push(this), Ne.length, this.$$.deleteScheduled = true, this;
      }
    });
    let t3 = Symbol.dispose;
    t3 && (e3[t3] = e3.delete);
  })(), Object.assign(W2.prototype, {
    getPointee(e3) {
      return this.rawGetPointee && (e3 = this.rawGetPointee(e3)), e3;
    },
    destructor(e3) {
      var t3, n3;
      (t3 = (n3 = this).rawDestructor) == null || t3.call(n3, e3);
    },
    readValueFromPointer: A2,
    fromWireType: qe
  }), r2.noExitRuntime && (S3 = r2.noExitRuntime), r2.print && r2.print, r2.printErr && (f2 = r2.printErr), r2.wasmBinary && (p2 = r2.wasmBinary), r2.arguments && r2.arguments, r2.thisProgram && r2.thisProgram;
  var X2 = r2.preInit;
  if (X2) for (typeof X2 == "function" && (r2.preInit = X2 = [X2]); X2.length > 0; ) X2.shift()();
  var en, tn, Z, nn, rn, Q2, an, on, sn, cn, ln, un, dn, fn, pn, mn;
  function hn(e3) {
    en = e3.sa, tn = r2._malloc = e3.ta, Z = r2._free = e3.ua, nn = e3.va, rn = e3.xa, Q2 = e3.ya, an = e3.za, on = e3.Aa, sn = e3.Ba, cn = e3.Ca, ln = e3.Da, un = e3.Ea, dn = e3.Fa, fn = Xe.iiij = e3.Ga, pn = e3.qa, mn = e3.wa;
  }
  var gn = {
    aa: (e3, t3) => T3(e3)(t3),
    t: (e3) => {
      var t3 = new ge(e3);
      return t3.get_caught() || (t3.set_caught(true), _e--), t3.set_rethrown(false), D2.push(t3), nn(e3);
    },
    J: () => {
      Q2(0, 0);
      var e3 = D2.pop();
      un(e3.excPtr), O2 = null;
    },
    a: () => ve([]),
    i: (e3) => ve([e3]),
    m: (e3, t3) => ve([e3, t3]),
    fa: () => {
      D2.length || v2("no exception to throw");
      var e3 = D2[D2.length - 1], t3 = e3.excPtr;
      e3.set_rethrown(true), e3.set_caught(false), _e++, ln(t3), t3 = O2 = new _2(t3), ye(t3);
    },
    r: (e3, t3, n3) => {
      new ge(e3).init(t3, n3), ln(e3), e3 = O2 = new _2(e3), _e++, ye(e3);
    },
    d: (e3) => {
      e3 = O2 == null ? O2 = new _2(e3) : O2, be(e3);
    },
    ea: () => v2(""),
    T: (e3) => {
      var t3 = Ce[e3];
      delete Ce[e3];
      var n3 = t3.rawConstructor, r3 = t3.rawDestructor, i3 = t3.valueSize, a3 = t3.isTrivial, o3 = t3.fields, s3 = o3.map((e4) => e4.getterReturnTypeID).concat(o3.map((e4) => e4.setterArgumentTypeID));
      I2([e3], s3, (e4) => {
        var s4 = {};
        for (var [c3, l3] of o3.entries()) {
          let t4 = e4[c3], n4 = l3.getter, r4 = l3.getterContext, i4 = e4[c3 + o3.length], a4 = l3.setter, d3 = l3.setterContext;
          var u3 = i4.destructorFunction === null && !i4.argStackAlloc ? (e5, t5) => a4(d3, e5, i4.toWireType(null, t5)) : (e5, t5) => {
            var n5 = [];
            a4(d3, e5, i4.toWireType(n5, t5)), xe(n5);
          };
          s4[l3.fieldName] = {
            read: (e5) => t4.fromWireType(n4(r4, e5)),
            write: u3,
            optional: t4.optional
          };
        }
        return [{
          name: t3.name,
          fromWireType: (e5) => {
            var t4 = {};
            for (var n4 in s4) t4[n4] = s4[n4].read(e5);
            return r3(e5), t4;
          },
          toWireType: (e5, t4) => {
            for (var o4 in s4) if (!(o4 in t4) && !s4[o4].optional) throw TypeError(`Missing field: "${o4}"`);
            var c4;
            for (o4 in a3 && !e5 ? (c4 = Se(i3), Oe(c4, i3)) : (c4 = n3(), e5 && e5.push(r3, c4)), s4) s4[o4].write(c4, t4[o4]);
            return c4;
          },
          readValueFromPointer: A2,
          destructorFunction: a3 ? null : r3,
          argStackAlloc: a3
        }];
      });
    },
    W: () => {
    },
    ia: (e3, t3, n3, r3) => {
      t3 = R2(t3), P2(e3, {
        name: t3,
        fromWireType: function(e4) {
          return !!e4;
        },
        toWireType: function(e4, t4) {
          return t4 ? n3 : r3;
        },
        readValueFromPointer: function(e4) {
          return this.fromWireType(L2[e4]);
        },
        destructorFunction: null
      });
    },
    pa: (e3, t3, n3, r3, i3, a3, o3, s3, c3, l3, u3, d3, f3) => {
      u3 = R2(u3), a3 = G2(i3, a3), s3 && (s3 = G2(o3, s3)), l3 && (l3 = G2(c3, l3)), f3 = G2(d3, f3);
      var p3 = rt(u3);
      nt(p3, function() {
        st(`Cannot construct ${u3} due to unbound types`, [r3]);
      }), I2([
        e3,
        t3,
        n3
      ], r3 ? [r3] : [], (t4) => {
        t4 = t4[0];
        var n4, i4;
        r3 ? (n4 = t4.registeredClass, i4 = n4.instancePrototype) : i4 = B2.prototype;
        var o4 = Ye(u3, function() {
          var e4 = [...arguments];
          if (Object.getPrototypeOf(this) !== c4) throw new M2(`Use 'new' to construct ${u3}`);
          if (d4.constructor_body === void 0) throw new M2(`${u3} has no accessible constructor`);
          var t5 = d4.constructor_body[e4.length];
          if (t5 === void 0) throw new M2(`Tried to invoke ctor of ${u3} with invalid number of parameters (${e4.length}) - expected (${Object.keys(d4.constructor_body).toString()}) parameters instead!`);
          return t5.apply(this, e4);
        }), c4 = Object.create(i4, { constructor: { value: o4 } });
        o4.prototype = c4;
        var d4 = new Ie(u3, o4, c4, f3, n4, a3, s3, l3);
        if (d4.baseClass) {
          var m3;
          (m3 = d4.baseClass).__derivedClasses != null || (m3.__derivedClasses = []), d4.baseClass.__derivedClasses.push(d4);
        }
        var h3 = new W2(u3, d4, true, false, false), g3 = new W2(u3 + "*", d4, false, false, false), _3 = new W2(u3 + " const*", d4, false, true, false);
        return Ke[e3] = {
          pointerType: g3,
          constPointerType: _3
        }, it(p3, o4), [
          h3,
          g3,
          _3
        ];
      });
    },
    oa: (e3, t3, n3, r3, i3, a3) => {
      var o3 = dt(t3, n3);
      i3 = G2(r3, i3), I2([], [e3], (e4) => {
        e4 = e4[0];
        var n4 = `constructor ${e4.name}`;
        if (e4.registeredClass.constructor_body === void 0 && (e4.registeredClass.constructor_body = []), e4.registeredClass.constructor_body[t3 - 1] !== void 0) throw new M2(`Cannot register multiple constructors with identical number of parameters (${t3 - 1}) for class '${e4.name}'! Overload resolution is currently only performed using the parameter count, not actual type info!`);
        return e4.registeredClass.constructor_body[t3 - 1] = () => {
          st(`Cannot construct ${e4.name} due to unbound types`, o3);
        }, I2([], o3, (r4) => (r4.splice(1, 0, null), e4.registeredClass.constructor_body[t3 - 1] = ut(n4, r4, null, i3, a3), [])), [];
      });
    },
    E: (e3, t3, n3, r3, i3, a3, o3, s3, c3) => {
      var l3 = dt(n3, r3);
      t3 = R2(t3), t3 = ft(t3), a3 = G2(i3, a3), I2([], [e3], (e4) => {
        e4 = e4[0];
        var r4 = `${e4.name}.${t3}`;
        t3.startsWith("@@") && (t3 = Symbol[t3.substring(2)]), s3 && e4.registeredClass.pureVirtualFunctions.push(t3);
        function i4() {
          st(`Cannot call ${r4} due to unbound types`, l3);
        }
        var u3 = e4.registeredClass.instancePrototype, d3 = u3[t3];
        return d3 === void 0 || d3.overloadTable === void 0 && d3.className !== e4.name && d3.argCount === n3 - 2 ? (i4.argCount = n3 - 2, i4.className = e4.name, u3[t3] = i4) : (et(u3, t3, r4), u3[t3].overloadTable[n3 - 2] = i4), I2([], l3, (i5) => {
          var s4 = ut(r4, i5, e4, a3, o3, c3);
          return u3[t3].overloadTable === void 0 ? (s4.argCount = n3 - 2, u3[t3] = s4) : u3[t3].overloadTable[n3 - 2] = s4, [];
        }), [];
      });
    },
    ga: (e3) => P2(e3, ht),
    Q: (e3, t3, n3) => {
      t3 = R2(t3), P2(e3, {
        name: t3,
        fromWireType: (e4) => e4,
        toWireType: (e4, t4) => t4,
        readValueFromPointer: vt(t3, n3),
        destructorFunction: null
      });
    },
    R: (e3, t3, n3, r3, i3, a3, o3) => {
      var s3 = dt(t3, n3);
      e3 = R2(e3), e3 = ft(e3), i3 = G2(r3, i3), nt(e3, function() {
        st(`Cannot call ${e3} due to unbound types`, s3);
      }, t3 - 1), I2([], s3, (n4) => {
        var r4 = [n4[0], null].concat(n4.slice(1));
        return it(e3, ut(e3, r4, null, i3, a3, o3), t3 - 1), [];
      });
    },
    y: (e3, t3, n3, r3, i3) => {
      t3 = R2(t3);
      let a3 = r3 === 0, o3 = (e4) => e4;
      if (a3) {
        var s3 = 32 - 8 * n3;
        o3 = (e4) => e4 << s3 >>> s3, i3 = o3(i3);
      }
      P2(e3, {
        name: t3,
        fromWireType: o3,
        toWireType: (e4, t4) => t4,
        readValueFromPointer: yt(t3, n3, r3 !== 0),
        destructorFunction: null
      });
    },
    ka: (e3, t3, n3, r3) => {
      n3 = R2(n3), r3 = R2(r3), I2([], [e3, t3], (e4) => {
        let t4 = e4[0];
        return bt(t4.registeredClass.instancePrototype, n3, r3), [];
      });
    },
    u: (e3, t3, n3) => {
      var r3 = [
        Int8Array,
        Uint8Array,
        Int16Array,
        Uint16Array,
        Int32Array,
        Uint32Array,
        Float32Array,
        Float64Array
      ][t3];
      function i3(e4) {
        var t4 = E2[e4 >> 2], n4 = E2[e4 + 4 >> 2];
        return new r3(b2.buffer, n4, t4);
      }
      n3 = R2(n3), P2(e3, {
        name: n3,
        fromWireType: i3,
        readValueFromPointer: i3
      }, { ignoreDuplicateRegistrations: true });
    },
    S: (e3) => {
      P2(e3, xt);
    },
    ha: (e3, t3) => {
      t3 = R2(t3), P2(e3, {
        name: t3,
        fromWireType(e4) {
          var t4 = E2[e4 >> 2], n3 = Tt(e4 + 4, t4, true);
          return Z(e4), n3;
        },
        toWireType(e4, t4) {
          t4 instanceof ArrayBuffer && (t4 = new Uint8Array(t4));
          var n3, r3 = typeof t4 == "string";
          r3 || ArrayBuffer.isView(t4) && t4.BYTES_PER_ELEMENT == 1 || N2("Cannot pass non-string to std::string"), n3 = r3 ? Et(t4) : t4.length;
          var i3 = tn(4 + n3 + 1), a3 = i3 + 4;
          return E2[i3 >> 2] = n3, r3 ? Ot(t4, a3, n3 + 1) : L2.set(t4, a3), e4 !== null && e4.push(Z, i3), i3;
        },
        readValueFromPointer: A2,
        destructorFunction(e4) {
          Z(e4);
        }
      });
    },
    L: (e3, t3, n3) => {
      n3 = R2(n3);
      var r3, i3, a3;
      t3 === 2 ? (r3 = At, i3 = Pt, a3 = Mt) : (r3 = jt, i3 = Ft, a3 = Nt), P2(e3, {
        name: n3,
        fromWireType: (e4) => {
          var n4 = E2[e4 >> 2], i4 = r3(e4 + 4, n4 * t3, true);
          return Z(e4), i4;
        },
        toWireType: (e4, r4) => {
          typeof r4 != "string" && N2(`Cannot pass non-string to C++ string type ${n3}`);
          var o3 = a3(r4), s3 = tn(4 + o3 + t3);
          return E2[s3 >> 2] = o3 / t3, i3(r4, s3 + 4, o3 + t3), e4 !== null && e4.push(Z, s3), s3;
        },
        readValueFromPointer: A2,
        destructorFunction(e4) {
          Z(e4);
        }
      });
    },
    C: (e3, t3, n3, r3, i3, a3, o3, s3) => {
      Ce[e3] = {
        name: R2(t3),
        rawConstructor: G2(n3, r3),
        rawDestructor: G2(i3, a3),
        valueSize: o3,
        isTrivial: !!s3,
        fields: []
      };
    },
    U: (e3, t3, n3, r3, i3, a3, o3, s3, c3, l3) => {
      Ce[e3].fields.push({
        fieldName: R2(t3),
        getterReturnTypeID: n3,
        getter: G2(r3, i3),
        getterContext: a3,
        setterArgumentTypeID: o3,
        setter: G2(s3, c3),
        setterContext: l3
      });
    },
    ja: (e3, t3) => {
      t3 = R2(t3), P2(e3, {
        isVoid: true,
        name: t3,
        fromWireType: () => {
        },
        toWireType: () => {
        }
      });
    },
    da: () => {
      S3 = false, It = 0;
    },
    na: (e3, t3, n3) => {
      var [r3, ...i3] = Bt(e3, t3), a3 = r3.toWireType.bind(r3), o3 = i3.map((e4) => e4.readValueFromPointer.bind(e4));
      e3--;
      var s3 = Array(e3);
      return Rt(Ye(`methodCaller<(${i3.map((e4) => e4.name)}) => ${r3.name}>`, (t4, r4, i4, c3) => {
        for (var l3 = 0, u3 = 0; u3 < e3; ++u3) s3[u3] = o3[u3](c3 + l3), l3 += 8;
        var d3;
        switch (n3) {
          case 0:
            d3 = H2.toValue(t4)(...s3);
            break;
          case 2:
            d3 = Reflect.construct(H2.toValue(t4), s3);
            break;
          case 3:
            d3 = s3[0];
            break;
          case 1:
            d3 = H2.toValue(t4)[Ut(r4)](...s3);
        }
        return Vt(a3, i4, d3);
      }));
    },
    ba: mt,
    B: (e3) => e3 ? (e3 = Ut(e3), H2.toHandle(globalThis[e3])) : H2.toHandle(globalThis),
    P: (e3) => {
      e3 > 9 && (V[e3 + 1] += 1);
    },
    ma: (e3, t3, n3, r3, i3) => Lt[e3](t3, n3, r3, i3),
    la: (e3) => {
      xe(H2.toValue(e3)), mt(e3);
    },
    _: (e3, t3) => (Y2[e3] && (clearTimeout(Y2[e3].id), delete Y2[e3]), t3 && (Y2[e3] = {
      id: setTimeout(() => {
        delete Y2[e3], Jt(rn, e3, Yt());
      }, t3),
      timeout_ms: t3
    }), 0),
    $: (e3) => {
      var t3 = L2.length;
      e3 >>>= 0;
      var n3 = Zt();
      if (e3 > n3) return false;
      for (var r3 = 1; r3 <= 4; r3 *= 2) {
        var i3 = t3 * (1 + 0.2 / r3);
        if (i3 = Math.min(i3, e3 + 100663296), Qt(Math.min(n3, Xt(Math.max(e3, i3), 65536)))) return true;
      }
      return false;
    },
    Z: function(e3, t3, n3) {
      var r3 = w2();
      try {
        return T3(e3)(t3, n3);
      } catch (e4) {
        if (C2(r3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    N: function(e3, t3, n3, r3) {
      var i3 = w2();
      try {
        return T3(e3)(t3, n3, r3);
      } catch (e4) {
        if (C2(i3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    A: function(e3, t3, n3, r3, i3, a3) {
      var o3 = w2();
      try {
        return T3(e3)(t3, n3, r3, i3, a3);
      } catch (e4) {
        if (C2(o3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    b: function(e3, t3) {
      var n3 = w2();
      try {
        return T3(e3)(t3);
      } catch (e4) {
        if (C2(n3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    z: function(e3, t3, n3, r3) {
      var i3 = w2();
      try {
        return T3(e3)(t3, n3, r3);
      } catch (e4) {
        if (C2(i3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    h: function(e3, t3, n3) {
      var r3 = w2();
      try {
        return T3(e3)(t3, n3);
      } catch (e4) {
        if (C2(r3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    D: function(e3, t3, n3, r3, i3) {
      var a3 = w2();
      try {
        return T3(e3)(t3, n3, r3, i3);
      } catch (e4) {
        if (C2(a3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    g: function(e3, t3, n3, r3) {
      var i3 = w2();
      try {
        return T3(e3)(t3, n3, r3);
      } catch (e4) {
        if (C2(i3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    l: function(e3, t3, n3, r3, i3) {
      var a3 = w2();
      try {
        return T3(e3)(t3, n3, r3, i3);
      } catch (e4) {
        if (C2(a3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    n: function(e3, t3, n3, r3, i3, a3) {
      var o3 = w2();
      try {
        return T3(e3)(t3, n3, r3, i3, a3);
      } catch (e4) {
        if (C2(o3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    K: function(e3, t3, n3, r3, i3, a3, o3) {
      var s3 = w2();
      try {
        return T3(e3)(t3, n3, r3, i3, a3, o3);
      } catch (e4) {
        if (C2(s3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    O: function(e3, t3, n3, r3, i3, a3, o3) {
      var s3 = w2();
      try {
        return T3(e3)(t3, n3, r3, i3, a3, o3);
      } catch (e4) {
        if (C2(s3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    I: function(e3, t3, n3, r3, i3, a3, o3, s3) {
      var c3 = w2();
      try {
        return T3(e3)(t3, n3, r3, i3, a3, o3, s3);
      } catch (e4) {
        if (C2(c3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    H: function(e3, t3, n3, r3, i3, a3, o3, s3, c3) {
      var l3 = w2();
      try {
        return T3(e3)(t3, n3, r3, i3, a3, o3, s3, c3);
      } catch (e4) {
        if (C2(l3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    V: function(e3, t3, n3, r3, i3) {
      var a3 = w2();
      try {
        return fn(e3, t3, n3, r3, i3);
      } catch (e4) {
        if (C2(a3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    c: function(e3) {
      var t3 = w2();
      try {
        T3(e3)();
      } catch (e4) {
        if (C2(t3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    j: function(e3, t3) {
      var n3 = w2();
      try {
        T3(e3)(t3);
      } catch (e4) {
        if (C2(n3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    X: function(e3, t3, n3) {
      var r3 = w2();
      try {
        T3(e3)(t3, n3);
      } catch (e4) {
        if (C2(r3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    e: function(e3, t3, n3) {
      var r3 = w2();
      try {
        T3(e3)(t3, n3);
      } catch (e4) {
        if (C2(r3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    M: function(e3, t3, n3, r3, i3, a3, o3, s3, c3) {
      var l3 = w2();
      try {
        T3(e3)(t3, n3, r3, i3, a3, o3, s3, c3);
      } catch (e4) {
        if (C2(l3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    G: function(e3, t3, n3, r3, i3) {
      var a3 = w2();
      try {
        T3(e3)(t3, n3, r3, i3);
      } catch (e4) {
        if (C2(a3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    f: function(e3, t3, n3, r3) {
      var i3 = w2();
      try {
        T3(e3)(t3, n3, r3);
      } catch (e4) {
        if (C2(i3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    F: function(e3, t3, n3, r3, i3, a3, o3) {
      var s3 = w2();
      try {
        T3(e3)(t3, n3, r3, i3, a3, o3);
      } catch (e4) {
        if (C2(s3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    k: function(e3, t3, n3, r3, i3) {
      var a3 = w2();
      try {
        T3(e3)(t3, n3, r3, i3);
      } catch (e4) {
        if (C2(a3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    Y: function(e3, t3, n3, r3, i3, a3, o3, s3) {
      var c3 = w2();
      try {
        T3(e3)(t3, n3, r3, i3, a3, o3, s3);
      } catch (e4) {
        if (C2(c3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    o: function(e3, t3, n3, r3, i3, a3) {
      var o3 = w2();
      try {
        T3(e3)(t3, n3, r3, i3, a3);
      } catch (e4) {
        if (C2(o3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    s: function(e3, t3, n3, r3, i3, a3, o3) {
      var s3 = w2();
      try {
        T3(e3)(t3, n3, r3, i3, a3, o3);
      } catch (e4) {
        if (C2(s3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    x: function(e3, t3, n3, r3, i3, a3, o3, s3) {
      var c3 = w2();
      try {
        T3(e3)(t3, n3, r3, i3, a3, o3, s3);
      } catch (e4) {
        if (C2(c3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    q: function(e3, t3, n3, r3, i3, a3, o3, s3, c3) {
      var l3 = w2();
      try {
        T3(e3)(t3, n3, r3, i3, a3, o3, s3, c3);
      } catch (e4) {
        if (C2(l3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    v: function(e3, t3, n3, r3, i3, a3, o3, s3, c3, l3) {
      var u3 = w2();
      try {
        T3(e3)(t3, n3, r3, i3, a3, o3, s3, c3, l3);
      } catch (e4) {
        if (C2(u3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    p: function(e3, t3, n3, r3, i3, a3, o3, s3, c3, l3, u3) {
      var d3 = w2();
      try {
        T3(e3)(t3, n3, r3, i3, a3, o3, s3, c3, l3, u3);
      } catch (e4) {
        if (C2(d3), !(e4 instanceof g2)) throw e4;
        Q2(1, 0);
      }
    },
    w: (e3) => e3,
    ca: Kt
  }, $2 = await (async function() {
    function e3(e4) {
      return $2 = e4.exports, hn($2), te(), $2;
    }
    var t3 = ue(), n3 = r2.instantiateWasm;
    return n3 ? new Promise((r3) => {
      n3(t3, (t4) => r3(e3(t4)));
    }) : (y2 != null || (y2 = ae()), (function(t4) {
      return e3(t4.instance);
    })(await le(p2, y2, t3)));
  })();
  return await (async function() {
    var e3;
    ne();
    var t3 = r2.setStatus;
    t3 && (t3("Running..."), await new Promise((e4) => setTimeout(e4, 1)), setTimeout(t3, 1, "")), m2 || (re(), (e3 = r2.onRuntimeInitialized) == null || e3.call(r2), ie());
  })(), r2;
}
function S2(e2) {
  return J(x2, e2);
}
function he(e2) {
  S2({
    overrides: e2,
    equalityFn: Object.is,
    fireImmediately: false
  });
}
async function T2(e2, t2) {
  return X(x2, e2, t2);
}

// entries/qr-read.js
he({ locateFile: (name) => new URL(name, import.meta.url).href });
export {
  S2 as prepareZXingModule,
  T2 as readBarcodes,
  he as setZXingModuleOverrides
};
