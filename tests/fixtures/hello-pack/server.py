def _hello_cli(argv):
    print("hello from pack")
    return 0
pack_register("hello-pack", cli={"hello": _hello_cli}, payload={"hello": lambda: {"n": 42}}, get={"/api/hello": lambda q: {"ok": True}})
