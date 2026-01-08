import datetime

def main():
    print("你好！这是一个简单的 Python 脚本。")
    current_time = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print(f"当前时间是: {current_time}")

if __name__ == "__main__":
    main()
