namespace Shop.Web;

public static class Json
{
    public static string Write(object value) => value.ToString() ?? "";
}
