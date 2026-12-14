#!/usr/bin/env python3
"""首次启动时根据环境变量渲染 DSH profile。

模板：/opt/dsh/profile-base.yml（镜像内）
输出：$DSH_HOME/profiles/web/cordis.patch.yml

只替换与内网接入相关的三项，其余内容保持模板原样：
  HZ_VIBECODING_BASE_URL       模型网关地址（写入 llm-pi-ai.providers.*.baseURL）
  HZ_VIBECODING_MODELS         逗号分隔的模型 id 列表（替换 models 列表）
  HZ_VIBECODING_DEFAULT_MODEL  默认模型 id（替换 agent-default-model.model）

重写 models 列表时一并补上 reasoningEfforts：模型菜单的「思考」开关依赖它，
少了它 DSH 只会给客户端一份没有任何推理档位的模型目录。
"""
import os
import re
import sys

# 每个模型可选的思考档位：'off' 为关闭（默认），其余由客户端「思考」开关与等级菜单选择。
# 值是该档位下发给网关的拼写；'off' 用 vLLM 的 chat_template_kwargs.enable_thinking=false 表达。
REASONING_EFFORTS = "{ 'off': null, low: low, medium: medium, high: high }"


def replace_base_url(text, base_url):
    pattern = r'(?m)^(\s*)baseURL:\s*.*$'
    return re.sub(pattern, lambda m: f"{m.group(1)}baseURL: {base_url}", text, count=1)


def replace_models(text, models, limits=()):
    lines = text.splitlines()
    out = []
    index = 0
    replaced = False
    while index < len(lines):
        line = lines[index]
        out.append(line)
        if not replaced and re.match(r'^\s*models:\s*$', line):
            indent = len(line) - len(line.lstrip(' ')) + 2
            index += 1
            while index < len(lines):
                current = lines[index]
                if current.strip() == '':
                    index += 1
                    continue
                current_indent = len(current) - len(current.lstrip(' '))
                if current_indent < indent:
                    break
                index += 1
            for model in models:
                out.append(' ' * indent + f'- id: {model}')
                out.append(' ' * (indent + 2) + f'name: {model}')
                for key, value in limits:
                    out.append(' ' * (indent + 2) + f'{key}: {value}')
                out.append(' ' * (indent + 2) + f'reasoningEfforts: {REASONING_EFFORTS}')
            replaced = True
            continue
        index += 1
    return '\n'.join(out) + '\n'


def replace_default_model(text, model):
    pattern = r'(?ms)(- id: agent-default-model\b.*?\n\s+model:\s*)[^\s#]+'
    return re.sub(pattern, lambda m: m.group(1) + model, text, count=1)


def main():
    if len(sys.argv) != 3:
        print('用法: dsh-render-profile.py <模板> <输出>', file=sys.stderr)
        return 2
    source, target = sys.argv[1], sys.argv[2]
    with open(source, encoding='utf-8') as handle:
        text = handle.read()

    base_url = os.environ.get('HZ_VIBECODING_BASE_URL', '').strip()
    models_env = os.environ.get('HZ_VIBECODING_MODELS', '')
    models = [item.strip() for item in models_env.split(',') if item.strip()]
    default_model = os.environ.get('HZ_VIBECODING_DEFAULT_MODEL', '').strip()

    if base_url:
        if not base_url.startswith(('http://', 'https://')):
            print(f'[render-profile] WARN: baseURL 不是 http(s) 地址：{base_url}', file=sys.stderr)
        text = replace_base_url(text, base_url)
    if models:
        limits = []
        for field, env in [('contextWindow', 'HZ_VIBECODING_CONTEXT_WINDOW'), ('maxTokens', 'HZ_VIBECODING_MAX_TOKENS')]:
            value = os.environ.get(env, '').strip()
            if value.isascii() and value.isdigit() and int(value) > 0:
                limits.append((field, int(value)))
        text = replace_models(text, models, limits)
    if default_model:
        text = replace_default_model(text, default_model)

    with open(target, 'w', encoding='utf-8') as handle:
        handle.write(text)
    return 0


if __name__ == '__main__':
    sys.exit(main())
