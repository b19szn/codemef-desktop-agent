// A small window for test/desktop.manual.js to control.
using System; using System.Drawing; using System.Windows.Forms;
static class T { [STAThread] static void Main() {
  var f = new Form { Text = "Codemef Test Target", Width = 420, Height = 300, StartPosition = FormStartPosition.CenterScreen };
  var box = new TextBox { AccessibleName = "Note", Left = 20, Top = 20, Width = 340 };
  var pw = new TextBox { AccessibleName = "Secret", Left = 20, Top = 60, Width = 340, UseSystemPasswordChar = true };
  var check = new CheckBox { Text = "Option", Left = 20, Top = 100 };
  var out1 = new Label { Text = "count 0", Left = 200, Top = 140, Width = 150 };
  int n = 0; var b = new Button { Text = "Add one", Left = 20, Top = 135, Width = 120 };
  b.Click += (s, e) => { out1.Text = "count " + (++n); };
  f.Controls.AddRange(new Control[] { box, pw, check, b, out1 });
  Application.Run(f); } }
