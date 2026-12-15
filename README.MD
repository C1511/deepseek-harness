# 一、项目增量更新
### 1、更新代码版本后，执行一下脚本生成增量更新包
windows版本 [make-update.cmd](make-update.cmd)
Linux版本 [make-update.sh](make-update.sh)

### 2、脚本执行后生成相关构建产物，位于项目根目录[release](release)中

拷贝相关的产物文件夹于部署环境中，然后进入产物文件夹中执行

#### 第一步，校验并预检
```shell
sha256sum -c dsh-update-xxx.sh.sha256 &&
sudo bash ./dsh-update-xxx.sh --check /path/values-xxx.yaml
```
#### 第二步，正式更新
```shell
sudo bash ./dsh-update-xxx.sh /path/values-xxx.yaml
```

# 二、重置用户密码

### 1. 查看所有用户

```bash
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs list
```

### 2. 重置指定用户密码

以用户 `zhangsan` 为例。

**自动生成随机密码（推荐）**

```bash
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs passwd zhangsan
```

执行成功后，终端会显示新密码。

**手动指定新密码**

```bash
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs passwd zhangsan --password '新密码'
```

注意，手动指定的密码可能保留在命令历史中。

### 3. 重置后的效果

- 仅修改指定用户的密码。
- 该用户原有登录会话全部失效。
- 下次登录时强制修改密码。
- 保留历史对话、工作空间、文件和个人配置。
- 不影响其他用户。

其中 `dsh-pg` 是项目示例配置中的命名空间，请根据实际部署环境替换。

# 三、容器运行情况运维

## 1. 查看所有容器运行情况

```bash
sudo kubectl -n dsh-pg get pods -o wide
```

示例输出：

```text
NAME                         READY   STATUS    RESTARTS   AGE
dsh-portal-xxxxxxxx-xxxxx    2/2     Running   0          3d
dsh-user-1-xxxxxxxx-xxxxx    1/1     Running   0          2d
dsh-user-2-xxxxxxxx-xxxxx    1/1     Running   1          5h
postgres-0                   1/1     Running   0          7d
```

| 字段 | 含义 |
|---|---|
| READY | 已就绪容器数 / 容器总数 |
| STATUS | 运行状态 |
| RESTARTS | 重启次数 |
| AGE | Pod 创建时长 |
| IP | Pod 内部地址 |
| NODE | 所在服务器 |

## 2. 实时监控运行状态

每隔 2 秒自动刷新：

```bash
watch -n 2 'sudo kubectl -n dsh-pg get pods -o wide'
```

按 `Ctrl+C` 退出。

## 3. 查看每个容器的 CPU 和内存占用

```bash
sudo kubectl -n dsh-pg top pods --containers
```

查看整台服务器的资源占用：

```bash
sudo kubectl top nodes
```

以上两条命令需要集群已安装 Metrics Server。

## 4. 查看每个用户的工作台状态

```bash
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs list
```

查看指定用户：

```bash
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- \
  node /app/scripts/userctl.mjs show zhangsan
```

可以查看用户名、姓名、槽位、实例状态和最近登录时间等信息。

## 5. 查看容器运行日志

**门户服务**

```bash
sudo kubectl -n dsh-pg logs -f deploy/dsh-portal -c portal --tail=100
```

**Nginx 服务**

```bash
sudo kubectl -n dsh-pg logs -f deploy/dsh-portal -c nginx --tail=100
```

**PostgreSQL 数据库**

```bash
sudo kubectl -n dsh-pg logs -f postgres-0 --tail=100
```

**指定用户工作台**

```bash
sudo kubectl -n dsh-pg logs -f <Pod名称> -c dsh --tail=100
```

## 6. 排查异常容器

```bash
sudo kubectl -n dsh-pg describe pod <Pod名称>
```

查看最近的异常事件：

```bash
sudo kubectl -n dsh-pg get events \
  --field-selector type=Warning \
  --sort-by=.lastTimestamp
```

常见状态如下。

| 状态 | 含义 |
|---|---|
| `Running` | 正在运行，还需检查 READY |
| `Pending` | 等待调度或资源分配 |
| `CrashLoopBackOff` | 容器反复崩溃重启 |
| `ImagePullBackOff` | 镜像拉取失败 |
| `ContainerCreating` | 正在创建容器 |
| `OOMKilled` | 容器因内存不足被终止 |
| `Terminating` | 正在停止 |

**日常巡检建议直接使用这三条命令：**

```bash
sudo kubectl -n dsh-pg get pods -o wide
sudo kubectl -n dsh-pg top pods --containers
sudo kubectl -n dsh-pg exec deploy/dsh-portal -c portal -- node /app/scripts/userctl.mjs list
```

分别查看运行状态、资源占用和用户实例情况。

`dsh-pg` 为项目示例命名空间，如果实际环境不同，请替换为实际名称。

