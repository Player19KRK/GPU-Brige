import argparse
import asyncio
import json
from pathlib import Path

from server import mcp


async def main():
    tools = await mcp.list_tools()
    parser = argparse.ArgumentParser(description="GPU-Brige — 同源 MCP 命令行")
    parser.add_argument("tool", choices=[tool.name for tool in tools])
    group = parser.add_mutually_exclusive_group()
    group.add_argument("json_args", nargs="?", help="JSON 参数对象")
    group.add_argument("--file", type=Path, help="UTF-8 JSON 参数文件")
    args = parser.parse_args()
    params = json.loads(args.file.read_text(encoding="utf-8-sig") if args.file else args.json_args or "{}")
    result = await mcp.call_tool(args.tool, params)
    if isinstance(result, tuple):
        print(json.dumps(result[1], ensure_ascii=False, indent=2))
    else:
        for item in result:
            print(item.text)


if __name__ == "__main__":
    asyncio.run(main())
