// Wrong way: the domain reaches up into the web layer.
using Json = Shop.Web.Json;

namespace Shop.Domain;

public record Order(string Id)
{
    public Money? Total => Money.Zero;

    public string ToJson() => Json.Write(this);
}
