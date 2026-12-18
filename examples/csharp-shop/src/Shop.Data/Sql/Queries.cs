namespace Shop
{
    namespace Data.Sql
    {
        internal static class Queries
        {
            public const string Insert = "INSERT INTO orders VALUES (?)";

            public static void Log(string sql) => System.Console.WriteLine(sql);
        }
    }
}
