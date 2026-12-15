---
tags:
  - 逆向工程
  - 移动安全
  - 设备指纹
  - Android
  - 风控对抗
  - Native
summary: 结合真实取证代码（Unicorn AArch64 直调器、16 轮魔改 TEA、Frida SSO 内存读取、差分探针、ShadowHook 拦截、服务端唯一标识签发与分级降级机制），完整复盘一次移动端 Native 设备指纹与风控票据 SDK 的脱敏逆向审计。
---

# 从四层嵌套票据到文件系统纳秒快照：一次移动端 Native 设备指纹 SDK 的脱敏逆向与证伪实录

> **脱敏与合规声明**
>
> 本文仅作移动端安全架构分析、逆向工程方法论与风控防御思路探讨。文中涉及的业务平台、客户端名称、SDK 名称、域名、包名、AppKey、业务参数、错误码、硬编码密钥、自定义编码表及具体设备样本均已做**全面脱敏或占位替换**（下文统一以 `libfp.so`、`DeviceID`、`SignedTicket`、`FP-String` 等代称），不包含任何可直接复用的密钥常量、目标端点或灰产工具。
>
> 文中展示的代码片段均提炼自本次审计的真实取证脚本（已剥离平台标识与密钥），保留了真实的算法逻辑、内存布局、结构体偏移与证伪思路。

---

我一直觉得，做客户端逆向最容易掉进去的坑，不是“看不懂 ARM64 汇编”，而是 **“太早相信了自己上一轮写下的结论”**。

前阵子花了不少时间审计某大型 Android 平台内置的一套 Native 设备身份与风控票据 SDK（下文称 `libfp.so`）。最初的目标很单纯：弄清楚 H5 页面通过 JSBridge 向 Native 申请的那串 376 字符动态票据（下文称 `SignedTicket`）是怎么算出来的，以及背后的设备注册指纹串（下文称 `FP-String`）为何能在卸载重装、清理数据甚至重启手机后依然稳稳锚定同一台设备。

整个过程前前后后跑了六十多轮实验，期间我亲手推翻了自己十几条曾经写进台账的“确凿结论”。这篇文章不打算写成干巴巴的协议字段表，而是直接结合审计过程中写下的核心代码，把**“搭最小直调器 → 逐层纯算对拍 → 真机 Frida 打脸 → 差分探针与内核级 Hook 破案”**的完整闭环复盘一遍。

---

## 一、起手式：不靠黑盒，先写一个最小 AArch64 ELF 直调器

面对带混淆和多层嵌套的 Native 库，如果一开始就全靠静态反编译人肉翻译，很容易在某个字节序、偏移或隐式填充上差之毫厘、谬以千里。

我习惯先搭一个极简的 Unicorn ARM64 直调器（不接 JNI、不发网络包，只把 `.so` 当纯计算函数库调用），拿它当“原生 Oracle”来做逐分支对拍。关键其实就三件事：

1. **按 `PT_LOAD` 映射段并手写重定位**（处理 `R_AARCH64_RELATIVE`、`GLOB_DAT`、`JUMP_SLOT`、`ABS64`）；
2. **配好 `TPIDR_EL0` 和栈保护 Canary**，否则编译器插入的 stack-protector 检查会在函数返回时直接崩掉；
3. **把外部 PLT 符号统一映射到单条 `RET`（`0xD65F03C0`）指令的桩槽位**，在 `UC_HOOK_CODE` 里接管为 Python 实现（`memcpy`、`memset`、`rand` 等），写回 `X0` 后直接跳回 `LR`。

核心骨架如下：

```python
# 最小 AArch64 ELF 直调器核心逻辑（脱敏精简版）
def _map_runtime(self):
    uc = self.uc
    uc.mem_map(STACK_TOP, STACK_SZ)
    uc.mem_map(HEAP, HEAP_SZ)
    uc.mem_map(TLS, TLS_SZ)
    uc.mem_map(STUB_CODE, PAGE * 64)
    uc.reg_write(UC_ARM64_REG_SP, STACK_TOP + STACK_SZ - 0x1000)
    uc.reg_write(UC_ARM64_REG_TPIDR_EL0, TLS + 0x800)
    # 写入固定 stack canary（TPIDR_EL0 + 0x28），避免栈溢出检查误报
    uc.mem_write(TLS + 0x800 + 0x28, struct.pack('<Q', 0x1122334455667788))

def _stub(self, name):
    addr = STUB_CODE + len(self.sym_stub) * STUB_SLOT
    # 写入 ARM64 RET 指令，命中时由 UC_HOOK_CODE 接管到 Python 桩
    self.uc.mem_write(addr, struct.pack('<I', 0xD65F03C0))
    self.sym_stub[name] = addr
    self.stub_of[addr] = name
    return addr

def _hook_code(self, uc, address, size, user):
    if address in self.stub_of:
        name = self.stub_of[address]
        lr = uc.reg_read(UC_ARM64_REG_LR)
        ret = self._do_stub(name, uc)
        if ret is not None:
            uc.reg_write(UC_ARM64_REG_X0, ret & 0xFFFFFFFFFFFFFFFF)
        uc.reg_write(UC_ARM64_REG_PC, lr)
```

这里还有一个非常实用的小技巧：**把 `rand()` 桩固定返回 `0x12345678`（低字节 `0x78`）**。因为加密驱动的头部和填充依赖 `rand()`，把它钉死之后，原生函数就变成了完全确定性的输出，我们的纯算代码就能在不同输入长度上与 `.so` 做**逐字节无误差对拍**。

---

## 二、四层嵌套票据：16 轮魔改 TEA、掩码偏移与“模拟器假象”

从数据流上看，`SignedTicket` 的生成是一个四层流水线：

```text
Record (22 字段变长二进制)
  │
  ▼  [Layer 1] 16 轮大端 TEA + 双重异或链接
  │
  ▼  [Layer 2] 16 字节循环 XOR 掩码
  │
  ▼  [Layer 3] 标准 AES-128-CBC (PKCS#7)
  │
  ▼  [Layer 4] 运行期自定义 Base64 编码
  │
  ▼
SignedTicket (376 chars)
```

### 2.1 16 轮魔改 TEA + 双重异或链接

反编译看到 `0x9E3779B9` 时，第一反应很容易套用教科书里的 32 轮 TEA 和标准 CBC。但拿直调器对拍原生分组函数后，发现三处必须严丝合缝的细节：

1. **轮数为 16 轮**，密钥与分组均为大端序（`>4I` / `>II`）；
2. **链接方式是双重异或**，不是标准 CBC（标准 CBC 只异或前一块密文，这里加密后还要再异或前一块明文状态 `prev_st`）；
3. **明文流布局**：`S[0] = (rand & 0xF8) | pc`（低 3 位藏着填充长度 `pc`），紧接 `pc` 字节随机填充 + **定长 2 字节随机填充**，从偏移 `pc + 3` 才开始放 `Record` 本体，尾部补 `0x00` 对齐 8 字节块。

脱敏后的纯算驱动如下（在 11 种边界长度 `8, 63, 64, 65, 200, 377, 378, 379, 391, 392, 513` 上与原生直调 100% 逐字节一致）：

```python
def tea_encrypt_block(blk: bytes, key: bytes, rounds: int = 16) -> bytes:
    v0, v1 = struct.unpack('>II', blk)
    k = struct.unpack('>4I', key)
    delta, s = 0x9E3779B9, 0
    for _ in range(rounds):
        s = (s + delta) & 0xFFFFFFFF
        v0 = (v0 + (((v1 << 4) + k[0]) ^ (v1 + s) ^ ((v1 >> 5) + k[1]))) & 0xFFFFFFFF
        v1 = (v1 + (((v0 << 4) + k[2]) ^ (v0 + s) ^ ((v0 >> 5) + k[3]))) & 0xFFFFFFFF
    return struct.pack('>II', v0, v1)

def tea_seal(record: bytes, key: bytes, rnd=os.urandom) -> bytes:
    n = len(record)
    r = (n + 10) % 8
    pc = 0 if r == 0 else 8 - r
    nb = (n + 10 + 7) // 8

    # S[0] 低 3 位藏 pc，后接 pc + 2 字节随机数，再接 record 本体与 0 填充
    stream = bytearray([(rnd(1)[0] & 0xF8) | pc])
    stream += rnd(pc + 2)
    stream += record
    stream += bytes(max(0, nb * 8 - (pc + 3) - n))

    out = bytearray()
    prev_ct = bytes(8)
    prev_st = bytes(8)
    for i in range(nb):
        win = bytes(stream[8 * i : 8 * i + 8])
        st = bytes(a ^ b for a, b in zip(prev_ct, win)) if i else win
        c = bytes(a ^ b for a, b in zip(tea_encrypt_block(st, key), prev_st))
        out += c
        prev_ct, prev_st = c, st
    return bytes(out)
```

### 2.2 掩码层：并不是随机 Keystream，而是 `riffle` 派生

第二层曾一度被误判为“392 字节随机密钥流”。实际追踪完输入输出后，发现它是一个**完全由业务入参 `infos` 确定的 16 字节循环异或掩码**：

```python
def riffle(md5_16: bytes, const_a: bytes) -> bytes:
    # 将 MD5(infos) 与反序后的常量逐字节交替穿插
    out = bytearray()
    for a, b in zip(md5_16, const_a[::-1]):
        out += bytes([a, b])
    return bytes(out)

def derive_mask(infos: bytes, const_a: bytes, gen16: bytes) -> tuple[bytes, bytes, bytes]:
    const_rot = const_a[-2:] + const_a[:-2]
    q0 = rc4(const_rot[:8], const_rot[:8]) + bytes(8)
    q1 = hashlib.md5(riffle(hashlib.md5(infos).digest(), const_a)).digest()
    s16 = bytes(a ^ b for a, b in zip(q0, q1))
    chk = (zlib.crc32(s16) >> 16).to_bytes(2, 'big')

    # 注意偏移陷阱：掩码切片取自 20B 内部头的 [4:20]，即 S16[2:16] || chk
    # 如果误从 24B 完整载荷头取 [4:20]，会错位 2 字节
    hdr20 = MAGIC_INNER_2B + s16 + chk
    mask = bytes(a ^ b for a, b in zip(gen16, hdr20[4:20]))
    return mask, s16, chk
```

这里顺带澄清了两个误解：
1. `GEN16` 对应的派生函数我用直调器穷举了全部 `65536` 个 `seed`，它内部没有 `rand()` 或时钟调用，只有 6 个常量分支（`seed` 为 `0/1/2/3/5` 对应 5 个分支，其余 `65531` 个值全落到同一个默认常量）；
2. 同一设备连发 11 次请求，`S16` 只有 2 种取值（严格对应 2 种 `infos` 入参）。票据每次变化，靠的是 `Record` 里的毫秒时间戳、8 字节随机盐以及 TEA 随机头块，而不是掩码随机。

### 2.3 最痛的一课：Unicorn 制造的“标准 Base64 假象”

上面三层和 AES-128-CBC 全部在直调器里逐字节对拍通过后，我用**标准 Base64 字母表**解开了 Unicorn 产出的票据，Magic Header 和 `crc32(S16) >> 16` 校验全绿。于是我在台账里记了一笔：“实测是标准 Base64，不存在自定义表。”

直到后来在真机上 Hook 住票据包装函数拿到真实样本，当场翻车：
- Unicorn 产出的票据用标准表能解出正确 Magic；
- 真机样本的前 8 字符完全不同，用标准表解出来是一堆乱码，换回自定义字母表后 Magic 和 CRC 校验立刻通过。

查明原因后哭笑不得：**自定义字母表是在 SDK 完整初始化流程里动态写进 `.bss` 段的**。我的最小直调器跳过了初始化入口，`.bss` 槽位为全零，编码函数检测到表未初始化，**静默 fallback 到了标准 Base64 表**！

这也成了本次审计最核心的一条纪律：**模拟器只能证明局部指令逻辑没读错，真机样本才是唯一的 Ground Truth。**

---

## 三、真机 Frida 取证：拆穿 Record 里的“伪黑盒字段”

解开真机样本后，22 个字段的 `Record` 里还藏着一个结构怪癖和两个看似“设备私有”的神秘字段。

先说结构怪癖：前面所有变长字段都是大端 2 字节长度前缀（`>H`），唯独最后一个 16 字节摘要字段 `f19` 的长度前缀**只有 1 字节（`0x10`）**，后接 16 字节摘要与 4 字节 `0x00`，导致整条真机 `Record` 的总长度是一个奇数（231 字节）。

再说那两个同机连续 11 次采样纹丝不动的字段：`f19`（16B）与 `f9`（15B）。

### 3.1 读取 ARM64 `libc++` SSO 字符串的 Frida 技巧

为了在真机冷启动时 Hook 住 Native 侧的 Provider 槽位和字符串解密器，我们需要在 Frida 里安全读取 `libc++` 的 `std::string`（24 字节 SSO 布局）和 `std::vector<std::string>`，同时记录调用方的 `LR`（相对基址偏移），把每个解密常量归因回具体的调用函数：

```javascript
// 真机 Frida 读取 ARM64 libc++ std::string（24B SSO 布局）
function readLibcxxString(p) {
  try {
    const b0 = p.readU8();
    if (b0 & 1) {
      // 长字符串模式：[0]=cap|1, [8]=len, [16]=data_ptr
      const len = p.add(8).readU64().toNumber();
      const ptr = p.add(16).readPointer();
      return ptr.readUtf8String(Math.min(len, 256));
    }
    // 短字符串内联模式：[0]=len<<1, [1..22]=inline_chars
    return p.add(1).readUtf8String(Math.min(b0 >> 1, 22));
  } catch (e) {
    return '?';
  }
}

// 挂钩字符串表解密函数，按调用方 LR 偏移归因每个敏感字符串
Interceptor.attach(modBase.add(OFF_STR_DECRYPT), {
  onEnter(args) {
    this.lr = this.returnAddress.sub(modBase).toInt32();
  },
  onLeave(ret) {
    const s = ret.readCString(64) || '';
    if (s) send({ tag: 'dec', lr: '0x' + this.lr.toString(16), s });
  }
});
```

### 3.2 `f19`：藏在票据里的隐蔽 TLS 抗代理哨兵

Hook 住真机 Provider 槽位（`+0xB0`）后，原本以为会打出一串硬件 ID，结果弹出来的是一段完整的 X.509 证书链 Issuer 列表：

```text
CN=DigiCert ...,O=DigiCert, Inc.,C=US;CN=...
```

回到 Java 层交叉验证，确认它正是 TLS 握手时提取服务端证书链、把每级证书的 RFC2253 `Issuer DN` 用 `;` 拼接后求出的 MD5。在本地用 `openssl` 复现验证，逐字节命中真机 `f19`：

```python
def compute_f19(host: str, port: int = 443) -> bytes:
    out = subprocess.run(
        f'echo | openssl s_client -connect {host}:{port} -servername {host} -showcerts 2>/dev/null',
        shell=True, capture_output=True
    ).stdout.decode('latin1')
    certs = re.findall(r'-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----', out, re.S)
    dns = []
    for cert_pem in certs:
        p = subprocess.run(
            ['openssl', 'x509', '-noout', '-issuer', '-nameopt', 'RFC2253'],
            input=cert_pem, text=True, capture_output=True
        ).stdout.strip()
        if 'issuer=' in p:
            dns.append(p.split('issuer=', 1)[1])
    return hashlib.md5(';'.join(dns).encode()).digest()
```

这个设计从防御角度看非常巧妙：**它是一个完全静默的 Anti-MITM 哨兵**。如果分析者在手机上挂了抓包代理并装了自签名 CA，哪怕客户端没有做强硬的 SSL Pinning 直接断网，被替换证书后的 Issuer 摘要也会悄悄跟着 `SignedTicket` 一起发回服务端，服务端解密即可无感标记代理环境。

### 3.3 `f9`：伪装成硬件指纹的“进程级缓存时间戳”

另一个 15 字节恒定字段 `f9`（30 位 hex），在清掉进程重新构建并对比两次样本后彻底现形：

```text
进程 A: 1796897643946 | 32f6fe0a5da109bc0
进程 B: 1796900038408 | 4cde1b70608036380
        ^^^^^^^^^^^^^   ^^^^^^^^^^^^^^^^^
        13位毫秒时间戳     17位随机 hex
```

前 13 位分秒不差对应进程初始化时刻，后 17 位是随机 hex，仅在单进程内记忆化复用。换进程即变，并非硬件特征。

---

## 四、全场最硬反转：设备指纹串的三次推翻与差分探针破案

如果说 `SignedTicket` 是业务调用的入场券，那么设备注册阶段上报的 `FP-String`（约 1.4 KB、75 个 `k1:...;k2:...;` 键值对）才是给设备“定魂”的底层指纹。

我对它的认知经历了三次彻底反转：

1. **第一轮误判**：看到串里大量 `1970-08-20 17:36:12.903999998+0800` 的时间项，凭直觉当成“假特征”，全改成了当前墙钟时间；
2. **第二轮推翻**：直接从真机 `.bss` 全局缓存 dump 出 1397 字节本体，发现真机里本来就混着三种时间基准（19 项 `1970-01-01 + 偏移`、4 项 `当年-01-01 00:00:xx`、7 项真实墙钟），于是改口猜测是“单调时钟 `uptime` + 墙钟”；
3. **第三轮彻底破案**：清数据 + 重启真机（`/proc/uptime` 归零，且应用私有目录下无持久化缓存），再次 dump 同一个 `.bss` 全局变量——**1397 字节、纳秒小数点后九位，逐字节一字不差！**

### 4.1 离线差分探针 + 全盘 `stat` 纳秒级比对

既然跨重启、跨清数据不变，又不是单调时钟，源头只能是**文件系统元数据**。

一方面，我在离线仿真框架里写了**差分污点探针（Differential Probe）**：拦截 ARM64 `struct stat` 填充函数，按路径给 `st_ino (+0x08)`、`st_nlink (+0x14)`、`st_atime/mtime/ctime (+0x48/+0x58/+0x68)` 注入唯一编号，直接观察 `.bss` 里的哪一个 `kN` 跟着跳变：

```python
# 离线差分探针：给不同系统路径注入唯一 stat 字段，定位 path.field -> kN 的映射
def install_stat_diff_probe(emu):
    orig = emu._fill_stat
    def patched(stat_ptr, path='', size=0x1234):
        r = orig(stat_ptr, path, size)
        tag = (zlib.crc32(path.encode()) % 4096) or 1
        buf = bytearray(emu.uc.mem_read(stat_ptr, 136))
        struct.pack_into('<Q',  buf, 0x08, 900000 + tag)  # st_ino
        struct.pack_into('<I',  buf, 0x14, 500 + tag)     # st_nlink
        # 分别给 atime / mtime / ctime 注入可区分的基准值
        for off, base in ((0x48, 200000), (0x58, 300000), (0x68, 400000)):
            struct.pack_into('<qq', buf, off, base + tag, 0)
        emu.uc.mem_write(stat_ptr, bytes(buf))
        return r
    emu._fill_stat = patched
```

另一方面，我在真机上直接遍历 `/data/*`、`/data/system/*`、`/data/misc/*`、`/storage/emulated/0/Android/*`、`/mnt/*` 等目录（采集 5500+ 个纳秒级 `atime/mtime/ctime`）以及 `statfs` 分区信息做精确字符串比对：
- **27 个时间项里，26 个在纳秒位上精确命中具体路径**（例如 `k1/k21/k71/k73` 同源命中 `/data/backup` 的 `atime`，`k17/k18` 分别命中 `/data/data` 的 `atime` 与 `mtime`，`k48` 命中 `/data/dalvik-cache` 的 `mtime`，以及 `/data/system/` 下锁屏、传感器、同步、网络统计、电量历史等目录）；
- **`k5 / k6 / k7` 精确命中 `statfs`**：`k5` = `/data` 的 `Blocks.Total`，`k6` = `/data` 的 `Inodes.Total`（推翻了我之前猜它是内存总量的结论），`k7` = `/` 的 `Blocks.Total`。

这就完美解释了为何会出现 `1970` 和年初基准：手机刷机或首次开机时，内核在硬件 RTC 尚未与网络同步前创建了这些系统目录，把默认时钟起点写进了磁盘 inode，此后在 `relatime/noatime` 策略下几乎不再刷新，永久沉淀为一台真机的物理“年轮”。

### 4.2 用 Zygisk + ShadowHook 做真机消融验证

为了验证服务端在归并 `DeviceID` 时到底依赖 `FP-String` 里的哪几类信号（时间、inode、nlink、statfs 还是 `boot_id`），我还写了一个精简的 Zygisk 实验模块做可控的消融测试。

这里踩了一个很真实的 Android 工程坑：**不能用 Zygisk 原生的 `pltHook`**——因为 `libfp.so` 是延迟加载（lazy-loaded）的，Zygisk 在 `postAppSpecialize` 提交 PLT Hook 时，目标 `.so` 根本还没映射进内存。

最终方案是改用 **ShadowHook（`SHADOWHOOK_MODE_SHARED`）直接 inline-hook `libc.so` 的 `stat / statfs / open` 家族**，通过配置文件开关独立控制每一类字段的偏移，并加上原子计数节流日志确认命中：

```cpp
// Zygisk + ShadowHook 消融实验核心片段（脱敏精简版）
inline void patch_stat(struct stat *st) {
    if (!st) return;
    if (g_cfg.enable.stat_time) {
        st->st_atime += g_cfg.offsets.time_shift_sec;
        st->st_mtime += g_cfg.offsets.time_shift_sec;
        st->st_ctime += g_cfg.offsets.time_shift_sec;
    }
    if (g_cfg.enable.stat_ino)   st->st_ino   ^= g_cfg.offsets.ino_mask;
    if (g_cfg.enable.stat_nlink) st->st_nlink += g_cfg.offsets.nlink_add;
}

inline void patch_statfs(struct statfs *sf) {
    if (!sf) return;
    if (g_cfg.enable.statfs_blocks) {
        sf->f_blocks ^= g_cfg.offsets.statfs_mask;
        sf->f_bfree  ^= g_cfg.offsets.statfs_mask;
        sf->f_bavail ^= g_cfg.offsets.statfs_mask;
    }
    if (g_cfg.enable.statfs_files) {
        sf->f_files  ^= g_cfg.offsets.statfs_mask;
        sf->f_ffree  ^= g_cfg.offsets.statfs_mask;
    }
}

extern "C" int hook_fstatat64(int dirfd, const char *path, struct stat *buf, int flags) {
    int r = SHADOWHOOK_CALL_PREV(hook_fstatat64, dirfd, path, buf, flags);
    if (r == 0) {
        trace_stat("fstatat64", path, dirfd);
        patch_stat(buf);
    }
    SHADOWHOOK_POP_STACK();
    return r;
}
```

把 `stat` 家族（`fstatat/fstatat64/stat/stat64/lstat/fstat`）、`statfs` 家族与 `open` 家族（针对 `boot_id` 路径重定向）全部按需开关后，就能以最小变量观察每一类内核信号对设备归并的真实权重。

---

## 五、服务端如何给设备签发唯一标识：画像三件套、幂等归并与分级降级

搞清楚了本地票据和文件系统指纹串之后，最核心的一个问题自然浮出水面：**服务端拿到客户端上报的这一大坨材料后，究竟是怎么决定给这台设备签发哪一个唯一标识（`DeviceID`）的？**

为什么同一台手机卸载重装、清光数据，重新注册后依然能拿回原来的 ID？而同样是合法的注册请求，为什么有时候拿到的是 36 位长标识，有时候却只拿到一个 16 位短标识？

顺着注册请求的 Protobuf 构造代码和一组控制变量在线实验，我们把服务端签发唯一标识的完整机制拼了出来。

### 5.1 客户端上报的“设备画像三件套”

注册请求的明文载荷 `params` 是一份自描述的 Protobuf，顶层拆为 `f1 (header)` 与 `f2 (device)` 两段。服务端做设备归并和可信度评估的依据，全部装在 `f2` 的三组核心材料里：

1. **基础身份与 23 项扩展环境表（`f2.1 .. f2.16`）**
   包含常规系统标识（`androidId`、安装 ID、OAID 等）、硬件与 ROM 属性（`brand / model / board / kernel / firstLevel`）、首次安装与更新时间，以及一组从 Java/Native 采集的环境标志位：
   - **多用户/工作资料检测**：通过 `Process.myUid() / 10000 != 0` 判定是否运行在分身或工作空间；
   - **克隆检测**：在缓存目录检查特定前缀的标记文件，命中即标记克隆并异步上报专门的审计事件；
   - **系统预装标记**：检查 `ApplicationInfo.flags & FLAG_SYSTEM` 及安装路径是否以 `/system` 开头。
2. **文件系统元数据快照（`f2.5 = FP-String`）**
   就是上一节破译的那 1.4 KB、75 个键值对的 `stat` 纳秒时间戳快照 + `statfs` 分区总块数与 inode 数。
3. **运行期安全态势快照（`f2.18` 加密 JSON）**
   这一项非常容易被忽略：Native 层会单独收集一份运行期对抗态势 JSON，用固定 16 字节 Key/IV 做一次 `AES-128-CBC` 加密后 Base64 塞进 `f2.18`。它囊括了几乎所有主流的移动端风控对抗维度：

```python
# f2.18 运行期安全态势快照结构（脱敏示意，基于真实逆向代码提炼）
def build_security_record(ts: int, cert_der: bytes, profile: dict) -> dict:
    # 宿主 APK 签名证书的 31-hash（与 Java String.hashCode 同构）
    cert_hash = 0
    for b in cert_der:
        cert_hash = (31 * cert_hash + b) & 0xFFFFFFFF
    if cert_hash >= (1 << 31):
        cert_hash -= (1 << 32)

    rec = {
        "0":  int(ts),
        "2":  [],               # /proc/self/maps 异常注入模块列表
        "10": 0,                # virtio 设备节点位图（虚拟化/模拟器特征）
        "11": 0,                # 云手机/模拟器系统属性位图
        "13": "",               # 当前开启的无障碍服务包名
        "16": 0,                # 证书链非空标志（0=正常，1=链为空）
        "17": cert_hash,        # 证书 DER 31-hash（防重打包）
        "18": "CN.O",           # 证书 Subject 的 CN + "." + O
        "19": profile["proxy"], # 代理 / VPN 命中项数
        "20": profile["debug"], # adb_enabled(1) | dev_options(2) 位图
        "22": "arm64-v8a",      # ABI
        "25": 0,                # Hook 框架（LSPosed/Riru/Zygisk）检测位
    }
    # 关键细节：真机 .so 对未命中的风险项（返回 0）直接不写入该键，而不是写 "20": 0
    for k in ("19", "20"):
        if rec.get(k) in (0, None):
            rec.pop(k, None)
    return rec
```

注意最后那两行 `pop`：**真机原生代码在风险位返回 `0`（无代理、未开 ADB）时压根不会写入对应的 JSON 键**。这和后面 JSBridge 的“多字段即指纹”是同一个道理——在构造干净画像时，硬写 `"19": 0, "20": 0` 反而会暴露异常。

### 5.2 端到端注册与会话密钥回包解密

整条注册签发链路是一次典型的“客户端临时对称密钥 + 服务端公钥信封”交互：

```text
客户端                                                      服务端
  │  1. 采集「画像三件套」→ 编码为明文 Protobuf (params)        │
  │  2. 随机生成一次性 session_key(16B) + session_iv(16B)       │
  │  3. pms = 双层 AES-CBC(params, session_key, session_iv)     │
  │  4. ky  = RSA-2048-PKCS1v15(session_key || session_iv)      │
  │  5. sn  = 34B 签名(cpt, ky, pms, tm, nn, seed_us)           │
  ├──── POST { cpt, ext, ky, nn, pms, sn, tm } ────────────────►│
  │                                                             │ 6. 验签 sn + RSA 解出 (key, iv)
  │                                                             │ 7. 解密 params，提取画像三件套
  │                                                             │ 8. 查设备归并索引 → 复用或铸造 ID
  │                                                             │ 9. 用同一组 (key, iv) AES 加密回包
  │◄─── 200 { code: 0, data: base64(AES(resp_pb)) } ────────────┤
  │ 10. 用本地 (session_key, session_iv) 解密 data              │
  │ 11. 提取 field 1 (ID16 槽) 与 field 2 (ID36 槽)             │
```

客户端解密并解析响应的核心代码非常干净（兼容 JSON 与原生 Protobuf 两种回包形态）：

```python
# 注册响应解密与双槽位提取（脱敏精简版）
def decode_register_response(resp_data_b64: str, session_key: bytes, session_iv: bytes) -> dict:
    ct = base64.b64decode(resp_data_b64)
    raw = pkcs7_unpad(aes128_cbc_decrypt(session_key, session_iv, ct))

    # 优先按 JSON 解析（键 "1" -> ID16 槽，"2" -> ID36 槽），否则严格按 Protobuf wire-type 解析
    try:
        obj = json.loads(raw.decode("utf-8"))
        id16 = str(obj.get("1") or obj.get("id16") or "")
        id36 = str(obj.get("2") or obj.get("id36") or "")
        if id36:
            return {"id16": id16, "id36": id36, "via": "json"}
    except Exception:
        pass

    pb = parse_protobuf_fields(raw)
    return {
        "id16": pb.get(1, b"").decode("latin1"),
        "id36": pb.get(2, b"").decode("latin1"),
        "via": "protobuf",
    }
```

### 5.3 服务端签发与归并的三大实证规律

靠猜永远猜不准服务端黑盒里写了什么，但通过控制变量做线上对照实验，我们可以把服务端的外部行为钉死。

#### 规律一：基于设备画像的幂等归并（Deterministic Issuance）

我们做了一组双向实测：
- **不同设备画像（每次用新随机 seed 派生整组 `androidId / installId / bootId / FP-String`）** 连续注册 3 次 → 服务端签发 **3 个完全不同的 36 位 hex 长标识**；
- **相同设备画像（固定同一个 seed）** 连续注册 2 次 → 服务端返回 **逐字符完全相同的同一个 36 位 hex 长标识**。

这证实 `DeviceID` 既不是客户端本地算的，也不是服务端每次无脑 `urandom` 吐一个新值，而是**服务端维护了一套以多维设备指纹为键的“设备归并索引”**：只要客户端上报的核心指纹簇命中既有记录，哪怕本地清过数据、重装过 App，服务端依然会幂等归并回原来的唯一标识；只有整组指纹发生实质变化时，才会铸造新 ID 并入库。

#### 规律二：两级信任降级签发（16 位短标识 vs 36 位长标识）

读反编译代码时，我发现客户端把 `ID16`（存储键 `"1"`）和 `ID36`（存储键 `"2"`）放在两个完全独立的槽位里——它们并不是“16 位由 36 位截断而来”的派生关系。那为什么正常情况下 `ID16` 和 `ID36` 拿到的值一模一样，某些异常环境下却只有 `ID16` 而没有 `ID36`？

单变量对照实验直接给出了答案：同一套合成画像，只动 `f2.5 (FP-String)` 这一个字段：

| 实验组 | 响应 `code` | `field 1`（ID16 槽） | `field 2`（ID36 槽） | 结论 |
|---|---|---|---|---|
| Baseline（`FP-String` 完整） | `0` | 36 hex 长标识 | **同 `field 1`**（36 hex） | 双槽写入同一个长标识 |
| **仅将 `FP-String` 置空** | `0` | **16 hex 短标识** | **空（字段不存在）** | **服务端静默降级！** |

这是一个极具启发性的风控设计：**服务端不会因为你缺了设备指纹就直接返回错误码把你拦在门外（那样等于明牌告诉对抗者“你的指纹没过”）**，而是照常返回 `code = 0`，但悄悄把签发等级降级为只发 16 位短标识、`ID36` 槽留空。等后续业务接口校验强设备身份时，拿不到合法 36 位长标识的设备自然寸步难行。

#### 规律三：18 字节长标识的内部结构、尾字节乌龙与物理自洽约束

把服务端下发的多条 36 位 hex（18 字节）长标识上下对齐，可以看到清晰的结构轮廓：

```text
[ 12 字节主体段 ] [ 2 字节固定结构位 ] [ 2 字节变化段 ] [ 2 字节服务端尾标 ]
```

顺带记录一段我自己的“过度警惕 → 被样本修正”的插曲：早期我方合成请求拿到的尾 2 字节几乎恒为某个固定值（如 `xx0a`），而手头两台测试真机拿到的分别是完全不同的两个尾值。我一度高度怀疑服务端在尾 2 字节里埋了“信任等级暗标”，把换机型、换版本、换随机种子、验 CRC-16 全测了一遍，尾值依旧纹丝不动。直到后来拿到第三台不同 ROM 版本的真机历史样本，发现真机拿到的尾字节竟然是仅差 1 的同族值（`xx09`），才彻底撤销了“尾字节聚集即风险”的误判——它更像是服务端签发集群的批次/版本标记，而非单点风险标。

反倒是另一处不起眼的细节真的抓出了硬伤：在批量跑 100 个随机 seed 生成设备画像时，我们发现有 **1% 的样本出现了 `lastUpdateMs < firstInstallMs`**（应用最后更新时间早于首次安装时间），原因是两个时间范围原本各自独立随机取值。对于任何有规则引擎的服务端风控来说，这种违背时间因果律的物理悖论，远比密码学细节更容易一枪毙命。

### 5.4 本地状态文件落盘与冷启动自举

拿到服务端下发的 `DeviceID` 后，Native 层并不会明文扔进 `SharedPreferences`，而是写入一个带 **14 字节二进制头**的本地状态文件：

```text
[ 14B 头: magic(0x66) | b64_len(u16LE) | 6 个字段长度切片 {10, 20, 8, 13, 158, 32} ]
[ Base64( 短标识前10B || localKey(20B) || RC4(ts64) || RC4(ts_str) || RC4(identity_json) || pkg(32B) ) ]
  └── 其中 RC4 密钥 = 前 10B + localKey(20B)（共 30 字节）
```

冷启动时，SDK 优先读取并解密这个状态文件：只要 `identity_json`（内含已签发的 `ID16 / ID36`）解析有效，就直接返回“已注册”状态、跳过网络注册分支；只有当状态文件丢失、损坏或被清数据时，才会重新走一遍上面的注册协议，并依靠服务端的**幂等归并机制**把这台真机重新映射回它原本的唯一标识。

---

## 六、注册信封协议：全零内层密钥、ChaCha20 微秒种子与第二个 `CBZ` 静默分支

聊完本地票据和设备指纹串，再往上看一层：设备首次注册时，Native 层是如何把明文 Protobuf（`params`）打包、加密并签名发往服务端的？

整个注册请求是一个 JSON 信封，核心包含三个密码学字段：会话密钥密文 `ky`、业务载荷密文 `pms`、以及 34 字节的请求签名 `sn`。

### 6.1 双层 AES 信封里的“未初始化上下文”

逆向 `pms` 的加密链路时，发现了一个非常有意思的工程现实：它做了两层 `AES-128-CBC`（PKCS#7），但**内层加密使用的 Key 和 IV 居然是全 0（`bytes(16)`）**——原因是密码学上下文在第一次被调用时压根没初始化，随后拼接 5 字节版本头（`0x03 || BE32(version)`），再用随机生成的 32 字节 `session_key || session_iv` 做外层 `AES-128-CBC`，而这 32 字节会话密钥本身则用内嵌的 RSA-2048（PKCS#1 v1.5）公钥加密后放进 `ky`：

```python
# REGISTER 信封载荷封装（脱敏精简版）
def seal_envelope_payload(params: bytes, session_key: bytes, session_iv: bytes,
                          version: int = 1) -> bytes:
    # 内层：ctx 未初始化即调用，等价于全 0 key/iv 的 AES-128-CBC
    inner = aes128_cbc_encrypt(bytes(16), bytes(16), pkcs7_pad(params))
    # 5 字节版本头：0x03 || BE32(version)
    body = b"\x03" + struct.pack(">I", version) + inner
    # 外层：随机 session_key / session_iv 加密（由 RSA-2048 包裹后放进 ky）
    return aes128_cbc_encrypt(session_key, session_iv, pkcs7_pad(body))
```

这个细节再次印证了逆向里的一句老话：**永远不要假设工业级 SDK 里每一步密码学操作都符合教科书最佳实践，以指令流实测为准。**

### 6.2 34 字节信封签名 `sn`：ChaCha20 + 双重 MD5 + 微秒时钟种子

相比 `pms`，信封签名 `sn`（34 字节 / 68 hex）的设计要花哨得多。它把实时时钟的**微秒部分**（`0..999999`，4 字节大端）作为 `seed` 直接嵌进签名里，同时拿它反序补 28 个 0 拼成 32 字节 Key 喂给 64-bit nonce 布局的 ChaCha20 生成密钥流，再串联两轮 MD5 和掩码异或：

```python
# 34 字节信封签名 sn 核心逻辑（脱敏精简版）
def compute_sn(cpt: str, ky_b64: str, pms_b64: str, tm: str, nn_hex: str,
               seed_us: int, runtime_prefix16: bytes) -> bytes:
    seed4 = int(seed_us).to_bytes(4, "big")
    # 1. 对信封核心字段做第一轮 MD5
    d1 = hashlib.md5((cpt + ky_b64 + pms_b64 + tm + nn_hex).encode()).digest()
    # 2. ChaCha20（64-bit nonce 布局）：key = seed4 反序 || 28B 零
    ks = chacha20_block(seed4[::-1] + bytes(28), CHACHA_NONCE_8B, counter=0)
    s16 = xor_bytes(d1, ks[:16])

    # 3. 将 s16[5] 与 d1[4] 穿插进 8 字节模板，再拼接运行期 16B 前缀做第二轮 MD5
    pad = bytes([PAD_TPL[0], s16[5], PAD_TPL[2], PAD_TPL[3],
                 d1[4], PAD_TPL[5], PAD_TPL[6], PAD_TPL[7]])
    blob = runtime_prefix16 + pad                  # 真机 24B / 兜底分支 8B
    d2 = hashlib.md5(blob).digest()

    # 4. 双重收口异或
    x = xor_bytes(d2, blob[-8:] * 2)
    mask = d1[0:4] + bytes([seed4[0], 0, 0, 0]) + s16[1:5] + TAIL_CONST_4B
    digest = xor_bytes(x, mask)
    return SN_MAGIC_4B + bytes([d1[4], s16[5]]) + seed4 + digest + bytes(8)
```

眼尖的读者可能已经注意到了注释里的 `真机 24B / 兜底分支 8B`——没错，这里又藏着**第二个“模拟器静默分叉”陷阱**：

在计算第二轮 MD5 之前，ARM64 汇编里有一条 `CBZ` 判断运行期 16 字节前缀指针是否为空：
- **真机完整初始化路径**：前缀非空，`blob` 为 `16 + 8 = 24` 字节；
- **Unicorn 局部模拟路径**：相关全局未初始化，指令流无声无息地滑进 `CBZ` 兜底分支，`runtime_prefix16 = b""`，`blob` 退化成 8 字节！

它和前面 `.bss` 自定义 Base64 表的套路如出一辙：**不崩溃、不报错、结构长度完全合法（同样是 34 字节），但跟真机走的是两条完全不同的路。** 如果不拿真机抓包样本做逐字节对拍，靠模拟器跑通就以为万事大吉，上线一样会被服务端拒之门外。

---

## 七、不止于 Native：Hybrid WebView 拦截、跨层一致性与归因陷阱

把底层算法、注册信封和文件系统指纹都跑通后，放到真实的 Hybrid（Native + WebView）链路里看，还有三个绕不开的工程面。

### 7.1 JSBridge 拦截与“多字段即指纹”

在 Hybrid 页面里，前端 JS 并非直接调用某个同步全局对象，而是通过动态创建/修改隐藏 `iframe` 的 `src` 属性发起自定义 scheme（如 `jsb://<method>/<seqid>/JsBridge.callback?...`），再由 Native 侧拦截后回调 `window.JsBridge.callback`。

在桌面沙箱环境做协议审计时，可以通过劫持 `HTMLIFrameElement.prototype.src` 的 setter 接管整条桥通信链路：

```javascript
// 拦截自定义 jsb:// 协议（脱敏精简版）
const proto = HTMLIFrameElement.prototype;
const desc = Object.getOwnPropertyDescriptor(proto, 'src');
Object.defineProperty(proto, 'src', {
  configurable: true,
  get() { return desc.get.call(this); },
  set(v) {
    if (typeof v === 'string' && /^jsb:/i.test(v)) {
      const res = dispatchBridgeCall(v); // 同步或异步派发至本地审计桩
      if (res && res.responses) {
        setTimeout(() => {
          const cb = resolveCallback(res.callbackName);
          if (cb) res.responses.forEach(payload => cb(payload));
        }, 0);
      }
      return desc.set.call(this, 'about:blank');
    }
    return desc.set.call(this, v);
  }
});
```

这里踩过两个很真实的细节坑：
1. **异步回调漏传 `callbackName`**：早期在异步接管票据申请桥方法时，返回对象漏带了 `callbackName`，导致页面侧找不到回调函数，静默等满 2 秒超时后直接发出了一个空票据；
2. **JSBridge 返回体“多字段即指纹”**：反编译对照真机桥返回 JSON 时，发现自己顺手多补了几个“以为有用”的字段——在风控眼里，**少字段是残缺，多字段同样是精准特征**。

### 7.2 WebView 运行时指纹对齐与不可逾越的硬边界

很多人做环境调试时，以为在网络层改掉 HTTP `User-Agent` 就够了。但 H5 页面运行在 WebView 里，页面脚本能直接采集到的“非手机证据”远不止 UA 一项：

```javascript
// WebView 运行时关键观测面审计与对齐（脱敏精简版）
// 1. Client Hints 低熵位 brands 只放主版本号（如 "116"），塞完整版本号会被直接判假
const brands = [
  { brand: 'Not_A Brand', version: '24' },
  { brand: 'Android WebView', version: chromeMajor },
  { brand: 'Chromium', version: chromeMajor }
];
defineGetter(Navigator.prototype, 'userAgentData', { brands, mobile: true, platform: 'Android', ... });

// 2. WebGL 渲染器：拦截 UNMASKED_VENDOR (0x9245) / UNMASKED_RENDERER (0x9246)
for (const Ctx of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
  const orig = Ctx.prototype.getParameter;
  Ctx.prototype.getParameter = function (p) {
    if (p === 0x9245) return profile.gpuVendor;
    if (p === 0x9246) return profile.gpuRenderer;
    return orig.apply(this, arguments);
  };
}

// 3. 屏幕几何、DPI 与触控媒体查询（桌面端默认 pointer:fine / hover:hover）
defineGetter(Screen.prototype, 'width', profile.width);
defineGetter(Screen.prototype, 'height', profile.height);
defineGetter(window, 'devicePixelRatio', Math.round((profile.dpi / 160) * 100) / 100);
// 同步覆盖 window.matchMedia 对 (pointer: coarse) / (hover: none) 的响应
```

但同样必须如实指出的是，**JS 层能覆盖的只是冰山一角**。在我们的跨层审计里，有三个层面是纯 JS 永远无法完美抹平的硬边界：
- **TLS / JA3 与 HTTP/2 帧指纹**：桌面端浏览器内核版本与移动端 WebView 内核版本的 `ClientHello` 扩展顺序与密码套件天然不同；
- **TCP/IP 协议栈指纹**：宿主操作系统的默认 TTL、窗口缩放因子与 TCP Options；
- **系统字体表与 Canvas 渲染**：宿主系统与移动 ROM 内置字库差异，极易在 Canvas/Font 探测下暴露。

### 7.3 自动化“干净度闸门”与错误码归因陷阱

最后两条工程纪律，帮我省下了最多的无效排查时间：

1. **用自动化回归闸门对抗记忆退化**：六十多轮迭代下来，人脑根本记不住所有隐式约束。我们把所有已证事实固化成了自动化自检脚本：每次改动后一键校验 `Record` 奇数长度、`f5 == f14 == DeviceID`、`f19 == MD5(TLS 链)`、`f9` 进程内记忆化（同会话相等、换进程变化）、自解回环逐字节一致、真机 11 条样本全量解码通过、以及 `FP-String` 的同路径时间戳一致性与确定性。只要任何一条违背，直接 `FAIL`。
2. **别被前端的“账号存在风险”兜底文案带偏**：排查敏感写接口报错时，前端弹出的中文提示是“您的账号存在风险”，让人本能以为设备指纹穿帮了。做了三向控制变量实验（带票据 vs 空票据、读接口 vs 写接口、核对服务端原始响应头英文错误文本）后才看清：客户端把多种服务端鉴权失败或业务资格不足的错误码，统一映射成了“存在风险”的兜底文案。**排查风控时，永远要以原始协议报文和控制变量为准，不要信 UI 文案。**

---

## 八、攻防复盘：站在安全研发视角看这套体系

换回“写客户端”的视角，这套 SDK 有四点防御思路非常值得借鉴：

- **运行期动态初始化敏感表 + 静默 Fallback**：把自定义编码表放在运行期写入 `.bss`，未初始化时不崩溃而是悄悄退化为标准表，极易误导局部模拟执行与静态分析者；
- **非设备信号的静默哨兵**：将 TLS 证书链 Issuer 摘要塞进业务票据，零额外权限开销即可无感识别 MITM 抓包环境；
- **从易改 API 转向系统物理副作用**：依赖 `stat` 纳秒级目录时间戳与 `statfs` 分区几何信息，既绕开了 Android 高版本的隐私权限收紧，又具备极强的跨重装稳定性与字段间强约束；
- **静默降级而非明牌拒签**：设备指纹残缺时照常返回 `code = 0`，但悄悄把 36 位长标识降级为 16 位短标识（`ID36` 留空），把风控拦截延后到高价值业务环节，极大增加了对抗者的归因成本；
- **多层互证而非单点死磕混淆**：客户端本地算法终究会被还原，真正抬高对抗成本的，是 Native、JSBridge、WebView、TLS 四个层面之间环环相扣的一致性校验。

---

## 写在最后

回过头看这几十轮审计，最让我有感触的瞬间，并不是四层加密链终于跑通的那一下，而是看到全盘 `stat` 扫出来的纳秒时间戳与真机 `.bss` 里的指纹串小数点后九位严丝合缝对齐的那一刻。

写客户端的人在把真实世界的物理痕迹编织进协议里，拆客户端的人则在顺着字节流把这些痕迹一层层还原出来。无论是做攻击面的审计还是防御侧的建设，**把猜想关进笼子，让真机证据和代码说话**，大概是少走弯路唯一靠谱的办法。
