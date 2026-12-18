mod line;

pub use line::Line;

pub struct Order {
    pub id: String,
    pub lines: Vec<Line>,
}

impl Order {
    pub fn new(id: &str) -> Self {
        Order { id: id.to_string(), lines: Vec::new() }
    }

    // Wrong way: the domain calls up into the API layer.
    pub fn resend(&self) {
        crate::api::serve();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;

    #[test]
    fn saves() {
        Store::default().save(Order::new("1"));
    }
}
