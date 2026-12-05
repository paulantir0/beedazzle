package beedazzle.fixture;
public class RuntimeFixture {
    public static int value() { return 7; }
    public static void main(String[] args) throws Exception {
        System.out.println(ProcessHandle.current().pid() + " " + ProcessHandle.current().info().startInstant().orElseThrow().toEpochMilli());
        System.out.flush();
        System.in.read();
    }
}
