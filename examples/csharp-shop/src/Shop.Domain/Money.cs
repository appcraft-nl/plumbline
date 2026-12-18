namespace Shop.Domain;

public record Money(decimal Amount)
{
    public static readonly Money Zero = new(0m);
}
